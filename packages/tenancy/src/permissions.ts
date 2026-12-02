import { SetMetadata } from '@nestjs/common';
import type { RolePermissionRegistry } from '@repo/contracts';
import type { RequestContext } from './context.js';
import type { RoleGrant, Tx } from './types.js';

export type { RolePermissionRegistry };

/** Where the scope id of a request comes from. `resolver:x` names an app-registered async resolver. */
export type ScopeSource =
  `body.${string}` | `params.${string}` | `query.${string}` | `resolver:${string}`;

export const CAN_KEY = 'tenancy:can';
export const AUTHENTICATED_KEY = 'tenancy:authenticated';

export interface CanMetadata {
  permission: string;
  scope?: { scope: string; from: ScopeSource };
}

/** Permission (and optional scope) a route needs. Metadata only; PermissionGuard reads it. */
export function Can(
  permission: string,
  scope?: { scope: string; from: ScopeSource },
): MethodDecorator {
  const meta: CanMetadata = scope ? { permission, scope } : { permission };
  return SetMetadata(CAN_KEY, meta);
}

/** Any logged-in user (for `/me`). Metadata only. */
export function Authenticated(): MethodDecorator {
  return SetMetadata(AUTHENTICATED_KEY, true);
}

/**
 * Allowed iff some grant gives the permission (via the role registry) and the grant is unscoped or its
 * scope equals the endpoint scope. No endpoint scope: any grant with the permission. Pure.
 */
export function can(
  grants: RoleGrant[],
  registry: RolePermissionRegistry,
  permission: string,
  scope?: { type: string; id: string },
): boolean {
  return grants.some(
    (g) =>
      (registry[g.role]?.includes(permission) ?? false) &&
      (scope === undefined ||
        g.scope === null ||
        (g.scope.type === scope.type && g.scope.id === scope.id)),
  );
}

/** Union of the permissions of all grants, sorted. Scope is ignored (it only narrows writes). */
export function effectivePermissions(
  grants: RoleGrant[],
  registry: RolePermissionRegistry,
): string[] {
  return [...new Set(grants.flatMap((g) => registry[g.role] ?? []))].sort();
}

/** Resolves the scope id of a request from the database, e.g. a reservation's warehouse. Runs in a short tenant tx. */
export type ScopeResolver = (a: {
  tx: Tx;
  ctx: RequestContext;
  params: Record<string, string>;
  body: unknown;
}) => Promise<string | null>;
