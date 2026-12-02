import { describe, expect, it, vi } from 'vitest';
import { ERROR_CODES } from '@repo/contracts';
import {
  AppError,
  backoffMs,
  canonicalJson,
  corsOptions,
  isRetryablePgError,
  loadConfig,
  baseEnvSchema,
  requestHash,
  withRetry,
} from './index.js';

describe('AppError', () => {
  it('takes its status from ERROR_CODES', () => {
    const e = new AppError('NO_AVAILABILITY', { detail: 'sold out' });
    expect(e.status).toBe(ERROR_CODES.NO_AVAILABILITY.status);
    expect(e.message).toBe('sold out');
    expect(new AppError('FORBIDDEN').message).toBe('Forbidden');
  });
});

describe('canonicalJson / requestHash', () => {
  it('ignores key order at every level', () => {
    expect(canonicalJson({ b: 1, a: { d: [3, { y: 1, x: 2 }], c: null } })).toBe(
      canonicalJson({ a: { c: null, d: [3, { x: 2, y: 1 }] }, b: 1 }),
    );
    expect(canonicalJson({ b: 1, a: 2 })).toBe('{"a":2,"b":1}');
  });
  it('drops undefined keys and maps undefined to null', () => {
    expect(canonicalJson({ a: undefined, b: 1 })).toBe('{"b":1}');
    expect(canonicalJson(undefined)).toBe('null');
  });
  it('serialises dates as JSON does', () => {
    expect(canonicalJson({ d: new Date('2026-01-01T00:00:00Z') })).toBe(
      '{"d":"2026-01-01T00:00:00.000Z"}',
    );
  });
  it('hash differs by method, path, user and body only', () => {
    const base = { method: 'POST', path: '/receipts', userId: 'u1', body: { a: 1, b: 2 } };
    const h = requestHash(base);
    expect(h).toMatch(/^[0-9a-f]{64}$/);
    expect(requestHash({ ...base, body: { b: 2, a: 1 } })).toBe(h);
    expect(requestHash({ ...base, userId: 'u2' })).not.toBe(h);
    expect(requestHash({ ...base, path: '/issues' })).not.toBe(h);
    expect(requestHash({ ...base, body: { a: 1, b: 3 } })).not.toBe(h);
  });
});

describe('backoffMs', () => {
  it('doubles up to the cap, with full jitter', () => {
    const max = () => 0.999999;
    expect(backoffMs(1, { random: max })).toBe(999);
    expect(backoffMs(2, { random: max })).toBe(1999);
    expect(backoffMs(4, { random: max })).toBe(7999);
    expect(backoffMs(20, { random: max })).toBe(299_999);
    expect(backoffMs(3, { random: () => 0 })).toBe(0);
  });
});

describe('retry', () => {
  it('recognises 40001 and 40P01, also wrapped in cause', () => {
    expect(isRetryablePgError({ code: '40001' })).toBe(true);
    expect(isRetryablePgError({ code: '40P01' })).toBe(true);
    expect(isRetryablePgError(new Error('wrapped', { cause: { code: '40001' } }))).toBe(true);
    expect(isRetryablePgError({ code: '23505' })).toBe(false);
    expect(isRetryablePgError(null)).toBe(false);
  });
  it('retries then succeeds', async () => {
    const fn = vi
      .fn<() => Promise<string>>()
      .mockRejectedValueOnce({ code: '40001' })
      .mockResolvedValueOnce('ok');
    await expect(withRetry(fn)).resolves.toBe('ok');
    expect(fn).toHaveBeenCalledTimes(2);
  });
  it('gives up after 3 attempts with CONCURRENCY_CONFLICT', async () => {
    const fn = vi.fn<() => Promise<string>>().mockRejectedValue({ code: '40P01' });
    await expect(withRetry(fn)).rejects.toMatchObject({
      code: 'CONCURRENCY_CONFLICT',
      status: 503,
    });
    expect(fn).toHaveBeenCalledTimes(3);
  });
  it('does not retry other errors', async () => {
    const boom = new Error('boom');
    const fn = vi.fn<() => Promise<string>>().mockRejectedValue(boom);
    await expect(withRetry(fn)).rejects.toBe(boom);
    expect(fn).toHaveBeenCalledTimes(1);
  });
});

describe('loadConfig', () => {
  const env = {
    PORT: '4101',
    DATABASE_URL: 'postgres://app_rw:x@localhost:5432/inventory',
    DATABASE_URL_JOBS: 'postgres://app_jobs:x@localhost:5432/inventory',
    JWT_SECRET: 'x'.repeat(32),
    JWT_ISSUER: 'inventory-api',
  };
  it('applies defaults and coerces', () => {
    const cfg = loadConfig(baseEnvSchema, env);
    expect(cfg.PORT).toBe(4101);
    expect(cfg.DEMO_MODE).toBe(false);
    expect(cfg.CORS_ORIGINS).toEqual(['http://localhost:5173', 'http://localhost:5174']);
  });
  it('lists every problem', () => {
    expect(() => loadConfig(baseEnvSchema, { JWT_SECRET: 'short' })).toThrow(
      /JWT_SECRET[\s\S]*PORT|PORT[\s\S]*JWT_SECRET/,
    );
  });
});

describe('corsOptions', () => {
  it('allows listed origins, patterns and no-origin requests only', () => {
    const { origin } = corsOptions(['https://a.example'], [/^https:\/\/[a-z0-9-]+\.pages\.dev$/]);
    const check = (o: string | undefined) => {
      let allowed: unknown;
      (origin as (o: string | undefined, cb: (e: Error | null, a?: unknown) => void) => void)(
        o,
        (_e, a) => {
          allowed = a;
        },
      );
      return allowed;
    };
    expect(check('https://a.example')).toBe(true);
    expect(check('https://pr-1.pages.dev')).toBe(true);
    expect(check(undefined)).toBe(true);
    expect(check('https://evil.example')).toBe(false);
  });
});
