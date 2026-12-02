import { SetMetadata } from '@nestjs/common';
import type { FieldPolicy, FieldPolicyRegistry, WritePolicyRegistry } from '@repo/contracts';

export type { FieldPolicy, FieldPolicyRegistry, WritePolicyRegistry };

export const SERIALIZE_KEY = 'tenancy:serialize';
export const WRITE_POLICY_KEY = 'tenancy:writePolicy';

/** Names the response resource, or `null` when nothing in the response is restricted. Metadata only. */
export function Serialize(resource: string | null): MethodDecorator {
  return SetMetadata(SERIALIZE_KEY, { resource });
}

/** Names the request schema whose fields FieldWriteGuard checks. Metadata only. */
export function WritePolicy(requestSchema: string): MethodDecorator {
  return SetMetadata(WRITE_POLICY_KEY, requestSchema);
}

const isPlainObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && Object.getPrototypeOf(v) === Object.prototype;

/**
 * Returns a copy of `value` without the keys the roles may not see (deleted, never nulled). Arrays and
 * `{ items, nextCursor }` pages are walked; nested resources follow the registry. Union over `roles`.
 * An unknown resource throws, so a typo fails closed instead of leaking.
 */
export function applyFieldPolicy(
  value: unknown,
  resource: string,
  roles: string[],
  registry: FieldPolicyRegistry,
): unknown {
  const policy = registry[resource];
  if (!policy) throw new Error(`No field policy for resource "${resource}"`);
  if (Array.isArray(value)) return value.map((v) => applyFieldPolicy(v, resource, roles, registry));
  if (!isPlainObject(value)) return value;

  const out: Record<string, unknown> = {};
  const isPage = Array.isArray(value.items) && 'nextCursor' in value;
  for (const [key, v] of Object.entries(value)) {
    if (isPage && key === 'items') {
      out[key] = applyFieldPolicy(v, resource, roles, registry);
      continue;
    }
    const allowed = policy.restricted[key];
    if (allowed && !allowed.some((r) => roles.includes(r))) continue;
    const nested = policy.nested?.[key];
    out[key] = nested ? applyFieldPolicy(v, nested, roles, registry) : v;
  }
  return out;
}

/** Fields present in `body` that none of `roles` may write. Absent (or undefined) keys are fine. Pure. */
export function unwritableFields(
  body: unknown,
  requestSchema: string,
  roles: string[],
  registry: WritePolicyRegistry,
): string[] {
  const policy = registry[requestSchema];
  if (!policy || !isPlainObject(body)) return [];
  return Object.entries(policy)
    .filter(
      ([field, allowed]) => body[field] !== undefined && !allowed.some((r) => roles.includes(r)),
    )
    .map(([field]) => field);
}
