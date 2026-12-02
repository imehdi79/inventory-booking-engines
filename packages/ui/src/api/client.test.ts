import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError, createApiClient } from './client.js';

const base = 'http://api.test';
afterEach(() => vi.unstubAllGlobals());

function stubFetch(res: Response) {
  const fn = vi.fn<typeof fetch>().mockResolvedValue(res);
  vi.stubGlobal('fetch', fn);
  return fn;
}

describe('createApiClient', () => {
  it('turns problem+json into ApiError', async () => {
    stubFetch(
      new Response(
        JSON.stringify({ type: 'x', title: 'Nope', status: 409, code: 'INSUFFICIENT_STOCK' }),
        { status: 409, headers: { 'Content-Type': 'application/problem+json' } },
      ),
    );
    const api = createApiClient({ baseUrl: base, getToken: () => null });
    const err = await api.get('/x').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect((err as ApiError).code).toBe('INSUFFICIENT_STOCK');
    expect((err as ApiError).status).toBe(409);
  });

  it('sends bearer token and Idempotency-Key, and calls onUnauthorized on 401', async () => {
    const fn = stubFetch(new Response('{}', { status: 200 }));
    const onUnauthorized = vi.fn();
    const api = createApiClient({ baseUrl: base, getToken: () => 'tok', onUnauthorized });
    await api.post('/y', { body: { a: 1 }, idempotencyKey: 'k1' });
    const headers = fn.mock.calls[0]?.[1]?.headers as Record<string, string>;
    expect(headers['Idempotency-Key']).toBe('k1');
    expect(headers.Authorization).toBe('Bearer tok');

    stubFetch(new Response('nope', { status: 401 }));
    await expect(api.get('/z')).rejects.toBeInstanceOf(ApiError);
    expect(onUnauthorized).toHaveBeenCalledOnce();
  });
});
