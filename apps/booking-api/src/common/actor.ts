import type { Money, OrgKind } from '@repo/contracts';
import type { RequestContext } from '@repo/tenancy';

/** Who is acting. Services take this plus a transaction; they never read the request context themselves. */
export interface Actor {
  orgId: string;
  userId: string;
  orgKind: OrgKind;
  roles: string[];
}

export const actorFromContext = (ctx: RequestContext): Actor => ({
  orgId: ctx.orgId,
  userId: ctx.userId,
  orgKind: ctx.orgKind,
  roles: ctx.roles.map((r) => r.role),
});

/** Injectable time source: tests move it instead of sleeping through TTLs. */
export interface Clock {
  now(): Date;
}
export const CLOCK: unique symbol = Symbol('CLOCK');
export const systemClock: Clock = { now: () => new Date() };

export const money = (amountMinor: number, currency: string): Money => ({ amountMinor, currency });
export const iso = (d: Date): string => d.toISOString();
export const isoOrNull = (d: Date | null): string | null => (d ? d.toISOString() : null);
