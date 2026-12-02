import { z } from 'zod';
import { IsoDateTime, Uuid } from '../common/primitives.js';

export const OrgKind = z.enum(['company', 'hotel_group', 'agency']).meta({ id: 'OrgKind' });
export type OrgKind = z.infer<typeof OrgKind>;

/** A role held by a user, optionally limited to one scope (e.g. a warehouse). */
export const RoleGrant = z
  .object({
    role: z.string(),
    scope: z.object({ type: z.string(), id: Uuid }).nullable(),
  })
  .meta({ id: 'RoleGrant' });
export type RoleGrant = z.infer<typeof RoleGrant>;

export const LoginRequest = z
  .object({ email: z.email(), password: z.string().min(1).max(200) })
  .meta({ id: 'LoginRequest' });
export type LoginRequest = z.infer<typeof LoginRequest>;

export const DemoLoginRequest = z.object({ userId: Uuid }).meta({ id: 'DemoLoginRequest' });
export type DemoLoginRequest = z.infer<typeof DemoLoginRequest>;

export const Me = z
  .object({
    userId: Uuid,
    name: z.string(),
    email: z.string(),
    orgId: Uuid,
    orgName: z.string(),
    orgKind: OrgKind,
    roles: z.array(RoleGrant),
    permissions: z.array(z.string()),
  })
  .meta({ id: 'Me' });
export type Me = z.infer<typeof Me>;

export const LoginResponse = z
  .object({ token: z.string(), expiresAt: IsoDateTime, user: Me })
  .meta({ id: 'LoginResponse' });
export type LoginResponse = z.infer<typeof LoginResponse>;

export const DemoUser = z
  .object({
    id: Uuid,
    name: z.string(),
    email: z.string(),
    orgName: z.string(),
    orgKind: OrgKind,
    roles: z.array(z.string()),
    can: z.string(),
    cannot: z.string(),
  })
  .meta({ id: 'DemoUser' });
export type DemoUser = z.infer<typeof DemoUser>;
