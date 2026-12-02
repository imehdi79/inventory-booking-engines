import { Inject, Injectable } from '@nestjs/common';
import { hash, verify } from '@node-rs/argon2';
import {
  OrgKind as OrgKindSchema,
  RoleGrant as RoleGrantSchema,
  type DemoUser,
} from '@repo/contracts';
import { RW_DB } from '@repo/server-kit';
import { sql } from 'drizzle-orm';
import { jwtVerify, SignJWT } from 'jose';
import { z } from 'zod';
import type { RequestContext } from './context.js';
import type { Db, OrgKind, RoleGrant } from './types.js';

export interface AuthUserRecord {
  id: string;
  orgId: string;
  orgKind: OrgKind;
  orgName: string;
  email: string;
  name: string;
  passwordHash: string;
}

/** What an app (or PgUserDirectory) must answer for login. Lookups bypass RLS via SECURITY DEFINER functions. */
export interface UserDirectory {
  findByEmail(email: string): Promise<AuthUserRecord | null>;
  findById(id: string): Promise<AuthUserRecord | null>;
  rolesFor(userId: string): Promise<RoleGrant[]>;
  listDemoUsers(): Promise<DemoUser[]>;
}

export const USER_DIRECTORY: unique symbol = Symbol('USER_DIRECTORY');

interface UserRow {
  id: string;
  org_id: string;
  org_kind: OrgKind;
  org_name: string;
  email: string;
  name: string;
  password_hash: string;
}
interface RoleRow {
  role: string;
  scope_type: string | null;
  scope_id: string | null;
}
interface DemoRow extends Omit<UserRow, 'password_hash'> {
  demo_can: string | null;
  demo_cannot: string | null;
}

const toRecord = (r: UserRow): AuthUserRecord => ({
  id: r.id,
  orgId: r.org_id,
  orgKind: r.org_kind,
  orgName: r.org_name,
  email: r.email,
  name: r.name,
  passwordHash: r.password_hash,
});

const toGrant = (r: RoleRow): RoleGrant => ({
  role: r.role,
  scope:
    r.scope_type !== null && r.scope_id !== null ? { type: r.scope_type, id: r.scope_id } : null,
});

/** Default directory, built on the auth_* SECURITY DEFINER functions (CONTRACT section 2.1). Apps may wrap it. */
@Injectable()
export class PgUserDirectory implements UserDirectory {
  constructor(@Inject(RW_DB) private readonly db: Db) {}

  private async rows<T>(query: ReturnType<typeof sql>): Promise<T[]> {
    return (await this.db.execute(query)).rows as T[];
  }

  async findByEmail(email: string): Promise<AuthUserRecord | null> {
    const [row] = await this.rows<UserRow>(sql`SELECT * FROM auth_find_user_by_email(${email})`);
    return row ? toRecord(row) : null;
  }

  async findById(id: string): Promise<AuthUserRecord | null> {
    const [row] = await this.rows<UserRow>(sql`SELECT * FROM auth_find_user_by_id(${id}::uuid)`);
    return row ? toRecord(row) : null;
  }

  async rolesFor(userId: string): Promise<RoleGrant[]> {
    return (await this.rows<RoleRow>(sql`SELECT * FROM auth_user_roles(${userId}::uuid)`)).map(
      toGrant,
    );
  }

  async listDemoUsers(): Promise<DemoUser[]> {
    const users = await this.rows<DemoRow>(sql`SELECT * FROM auth_list_demo_users()`);
    return Promise.all(
      users.map(async (u) => ({
        id: u.id,
        name: u.name,
        email: u.email,
        orgName: u.org_name,
        orgKind: u.org_kind,
        roles: [...new Set((await this.rolesFor(u.id)).map((g) => g.role))],
        can: u.demo_can ?? '',
        cannot: u.demo_cannot ?? '',
      })),
    );
  }
}

/** argon2id (the library default algorithm). */
export function hashPassword(plain: string): Promise<string> {
  return hash(plain);
}

export async function verifyPassword(hashed: string, plain: string): Promise<boolean> {
  try {
    return await verify(hashed, plain);
  } catch {
    return false; // a malformed hash never verifies
  }
}

const key = (secret: string) => new TextEncoder().encode(secret);

/** HS256 JWT with the roles copied in (A-07). `ttlSeconds` default 3600. */
export async function signToken(
  user: AuthUserRecord,
  roles: RoleGrant[],
  cfg: { secret: string; issuer: string; ttlSeconds?: number },
): Promise<{ token: string; expiresAt: string }> {
  const iat = Math.floor(Date.now() / 1000);
  const exp = iat + (cfg.ttlSeconds ?? 3600);
  const token = await new SignJWT({ org: user.orgId, kind: user.orgKind, name: user.name, roles })
    .setProtectedHeader({ alg: 'HS256' })
    .setSubject(user.id)
    .setIssuer(cfg.issuer)
    .setIssuedAt(iat)
    .setExpirationTime(exp)
    .sign(key(cfg.secret));
  return { token, expiresAt: new Date(exp * 1000).toISOString() };
}

const Claims = z.object({
  sub: z.string().min(1),
  org: z.string().min(1),
  kind: OrgKindSchema,
  name: z.string(),
  roles: z.array(RoleGrantSchema),
});

/** Verifies signature, issuer and expiry. The caller fills `requestId`. */
export async function verifyToken(
  token: string,
  cfg: { secret: string; issuer: string },
): Promise<RequestContext> {
  const { payload } = await jwtVerify(token, key(cfg.secret), {
    issuer: cfg.issuer,
    algorithms: ['HS256'],
  });
  const c = Claims.parse(payload);
  return {
    requestId: '',
    userId: c.sub,
    orgId: c.org,
    orgKind: c.kind,
    name: c.name,
    roles: c.roles,
  };
}
