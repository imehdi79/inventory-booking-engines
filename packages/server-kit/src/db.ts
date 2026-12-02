import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Pool } from 'pg';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { AppError } from './errors.js';

/** Drizzle on node-postgres, no schema generic (CONTRACT section 1: core query builder only). */
export type Db = NodePgDatabase;
export type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];

export interface PoolOptions {
  max?: number;
  applicationName?: string;
}

export function createPool(url: string, opts: PoolOptions = {}): Pool {
  const pool = new Pool({
    connectionString: url,
    max: opts.max ?? 10,
    ...(opts.applicationName ? { application_name: opts.applicationName } : {}),
  });
  // An idle client killed by the server (restart, pg_terminate_backend, DROP DATABASE ... FORCE) emits 'error' on the
  // pool; without a listener that crashes the process. The pool discards the client and opens a new one on demand.
  pool.on('error', (err) => {
    console.warn(
      `pg pool${opts.applicationName ? ` ${opts.applicationName}` : ''}: idle client error: ${err.message}`,
    );
  });
  return pool;
}

/** Nest DI tokens. `RW_*` is the app_rw pool (requests), `JOBS_*` the app_jobs pool (background jobs only). */
export const RW_DB: unique symbol = Symbol('RW_DB');
export const JOBS_DB: unique symbol = Symbol('JOBS_DB');
export const RW_POOL: unique symbol = Symbol('RW_POOL');
export const JOBS_POOL: unique symbol = Symbol('JOBS_POOL');

const RETRYABLE_CODES: ReadonlySet<string> = new Set(['40001', '40P01']);

/** Serialization failure or deadlock. Drizzle wraps driver errors, so look through `cause`. */
export function isRetryablePgError(err: unknown): boolean {
  for (let e: unknown = err, depth = 0; e && typeof e === 'object' && depth < 5; depth++) {
    const code = (e as { code?: unknown }).code;
    if (typeof code === 'string' && RETRYABLE_CODES.has(code)) return true;
    e = (e as { cause?: unknown }).cause;
  }
  return false;
}

/** Retries on 40001/40P01 with 10-50 ms jitter, then throws 503 CONCURRENCY_CONFLICT. Other errors pass through. */
export async function withRetry<T>(
  fn: () => Promise<T>,
  opts: { attempts?: number } = {},
): Promise<T> {
  const attempts = opts.attempts ?? 3;
  for (let attempt = 1; ; attempt++) {
    try {
      return await fn();
    } catch (err) {
      if (!isRetryablePgError(err)) throw err;
      if (attempt >= attempts) throw new AppError('CONCURRENCY_CONFLICT', { cause: err });
      await new Promise((resolve) => setTimeout(resolve, 10 + Math.random() * 40));
    }
  }
}

/** A plain transaction on the jobs pool (BYPASSRLS, no tenant context). Never use from request handlers. */
export function runJobTx<T>(jobsDb: Db, fn: (tx: Tx) => Promise<T>): Promise<T> {
  return jobsDb.transaction(fn);
}

/** Applies hand-written repeatable SQL files (CONTRACT section 1): directories in the given order, files by name, one transaction. */
export async function applyRepeatableSql(ownerPool: Pool, dirs: string[]): Promise<void> {
  const client = await ownerPool.connect();
  let current = '';
  try {
    await client.query('BEGIN');
    for (const dir of dirs) {
      const files = (await readdir(dir)).filter((f) => f.endsWith('.sql')).sort();
      for (const f of files) {
        current = join(dir, f);
        await client.query(await readFile(current, 'utf8'));
      }
    }
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw new Error(`Repeatable SQL failed in ${current || 'a directory'}`, { cause: err });
  } finally {
    client.release();
  }
}
