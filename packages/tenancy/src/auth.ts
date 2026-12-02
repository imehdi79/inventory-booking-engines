import type { DemoUser } from '@repo/contracts';
import type { RequestContext } from './context.js';
import type { OrgKind, RoleGrant } from './types.js';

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

/** Default directory, built on the auth_* SECURITY DEFINER functions (CONTRACT section 2.1). Apps may wrap it. */
export class PgUserDirectory implements UserDirectory {
  findByEmail(_email: string): Promise<AuthUserRecord | null> {
    throw new Error('not implemented');
  }
  findById(_id: string): Promise<AuthUserRecord | null> {
    throw new Error('not implemented');
  }
  rolesFor(_userId: string): Promise<RoleGrant[]> {
    throw new Error('not implemented');
  }
  listDemoUsers(): Promise<DemoUser[]> {
    throw new Error('not implemented');
  }
}

/** argon2id. */
export function hashPassword(_plain: string): Promise<string> {
  throw new Error('not implemented');
}

export function verifyPassword(_hash: string, _plain: string): Promise<boolean> {
  throw new Error('not implemented');
}

/** HS256 JWT with the roles copied in (A-07). `ttlSeconds` default 3600. */
export function signToken(
  _user: AuthUserRecord,
  _roles: RoleGrant[],
  _cfg: { secret: string; issuer: string; ttlSeconds?: number },
): Promise<{ token: string; expiresAt: string }> {
  throw new Error('not implemented');
}

/** Verifies signature, issuer and expiry. The caller fills `requestId`. */
export function verifyToken(
  _token: string,
  _cfg: { secret: string; issuer: string },
): Promise<RequestContext> {
  throw new Error('not implemented');
}
