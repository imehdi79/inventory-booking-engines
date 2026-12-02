import type { z } from 'zod';
import type { ErrorCode } from './errors.js';

export interface EndpointDef<
  P extends z.ZodType = z.ZodType,
  Q extends z.ZodType = z.ZodType,
  B extends z.ZodType = z.ZodType,
  R extends z.ZodType = z.ZodType,
> {
  method: 'GET' | 'POST';
  /** Express-style, e.g. `/items/:itemId`. */
  path: string;
  params?: P;
  query?: Q;
  body?: B;
  response: R;
  successStatus: 200 | 201;
  /** A permission name, or the literals 'public' / 'authenticated'. */
  permission: string;
  idempotent: boolean;
  errors: readonly ErrorCode[];
  summary: string;
  /** Scope for `@Can(permission, { scope: type, from })`; `from` is `body.x`, `params.x`, `query.x` or `resolver:name`. */
  scope?: { type: string; from: string };
  /** Only served when DEMO_MODE=true (404 otherwise). */
  demoOnly?: boolean;
}

export function defineEndpoint<
  P extends z.ZodType = z.ZodType,
  Q extends z.ZodType = z.ZodType,
  B extends z.ZodType = z.ZodType,
  R extends z.ZodType = z.ZodType,
>(def: EndpointDef<P, Q, B, R>): EndpointDef<P, Q, B, R> {
  return def;
}
