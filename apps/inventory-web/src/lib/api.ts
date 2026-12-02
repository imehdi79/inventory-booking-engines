import type { EndpointDef } from '@repo/contracts';
import { createApiClient } from '@repo/ui';
import type { z } from 'zod';
import { useSession } from './session';

export const api = createApiClient({
  baseUrl: import.meta.env.VITE_API_URL,
  getToken: () => useSession.getState().token,
  onUnauthorized: () => useSession.getState().clear(),
});

export interface CallArgs<E extends EndpointDef> {
  params?: Record<string, string>;
  query?: Record<string, string | number | boolean | undefined>;
  body?: z.input<NonNullable<E['body']>>;
  key?: string;
}

/** Calls an endpoint from `inventoryEndpoints`: fills path params, sends query/body, parses the response schema. */
export function call<E extends EndpointDef>(
  e: E,
  a: CallArgs<E> = {},
): Promise<z.output<E['response']>> {
  const path = e.path.replace(/:(\w+)/g, (_, k: string) => encodeURIComponent(a.params?.[k] ?? ''));
  const opts = { query: a.query, body: a.body, schema: e.response, idempotencyKey: a.key };
  const res = e.method === 'GET' ? api.get(path, opts) : api.post(path, opts);
  return res as Promise<z.output<E['response']>>;
}
