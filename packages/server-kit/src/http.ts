import { createHash } from 'node:crypto';
import { SetMetadata, type CorsOptions } from '@nestjs/common';

export const IS_PUBLIC_KEY = 'serverKit:public';
export const SKIP_IDEMPOTENCY_KEY = 'serverKit:skipIdempotency';
export const IDEMPOTENCY_HEADER = 'idempotency-key';

/** Route (or controller) that needs no JWT. Metadata only; AuthGuard reads it. */
export function Public(): MethodDecorator & ClassDecorator {
  return SetMetadata(IS_PUBLIC_KEY, true);
}

/** POST that needs no Idempotency-Key. Metadata only; TenantRequestInterceptor reads it. */
export function SkipIdempotency(): MethodDecorator {
  return SetMetadata(SKIP_IDEMPOTENCY_KEY, true);
}

function canonical(value: unknown): unknown {
  if (value === null || typeof value !== 'object') return value;
  const withToJson = value as { toJSON?: () => unknown };
  if (typeof withToJson.toJSON === 'function') return canonical(withToJson.toJSON());
  if (Array.isArray(value)) return value.map(canonical);
  const obj = value as Record<string, unknown>;
  return Object.fromEntries(
    Object.keys(obj)
      .sort()
      .filter((k) => obj[k] !== undefined)
      .map((k) => [k, canonical(obj[k])]),
  );
}

/** JSON with object keys sorted at every level, so equal bodies hash equal. `undefined` -> `null`. */
export function canonicalJson(value: unknown): string {
  return JSON.stringify(canonical(value)) ?? 'null';
}

/** `sha256(method + ' ' + routePath + '\n' + userId + '\n' + canonicalJson(body))` as hex (CONTRACT section 3). */
export function requestHash(input: {
  method: string;
  path: string;
  userId: string;
  body: unknown;
}): string {
  const text = `${input.method} ${input.path}\n${input.userId}\n${canonicalJson(input.body)}`;
  return createHash('sha256').update(text).digest('hex');
}

/** Allows listed origins and origins matching one of the patterns (e.g. Cloudflare preview subdomains). */
export function corsOptions(origins: string[], patterns: RegExp[] = []): CorsOptions {
  return {
    origin: (origin, callback) => {
      // No Origin header: same-origin or non-browser client.
      const allowed = !origin || origins.includes(origin) || patterns.some((p) => p.test(origin));
      callback(null, allowed);
    },
    credentials: false,
    exposedHeaders: ['x-request-id', 'idempotent-replayed'],
  };
}
