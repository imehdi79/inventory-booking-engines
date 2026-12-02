import { bookingEndpoints } from '@repo/contracts';
import { createApiClient } from '@repo/ui';
import type { z, ZodType } from 'zod';
import { useSession } from './session';

const baseUrl = import.meta.env.VITE_API_URL;

const client = createApiClient({
  baseUrl,
  getToken: () => useSession.getState().token,
  onUnauthorized: () => useSession.getState().clear(),
});

type Endpoints = typeof bookingEndpoints;
export type EndpointName = keyof Endpoints;
export type Out<K extends EndpointName> = z.output<Endpoints[K]['response']>;
type Body<K extends EndpointName> = z.input<NonNullable<Endpoints[K]['body']>>;

interface CallArgs<K extends EndpointName> {
  params?: Record<string, string>;
  query?: Record<string, string | number | boolean | undefined>;
  body?: Body<K>;
  /** One key per user action; reuse it when retrying. */
  key?: string;
  signal?: AbortSignal;
}

/** Typed call of one `bookingEndpoints` entry: method, path and response schema come from the contract. */
export function call<K extends EndpointName>(name: K, a: CallArgs<K> = {}): Promise<Out<K>> {
  const def = bookingEndpoints[name];
  let path: string = def.path;
  for (const [k, v] of Object.entries(a.params ?? {})) {
    path = path.replace(`:${k}`, encodeURIComponent(v));
  }
  const opts = {
    query: a.query,
    body: a.body,
    idempotencyKey: a.key,
    signal: a.signal,
    schema: def.response as unknown as ZodType<Out<K>>,
  };
  return def.method === 'GET' ? client.get(path, opts) : client.post(path, opts);
}
