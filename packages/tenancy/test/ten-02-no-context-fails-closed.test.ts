import { sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { createPool } from '@repo/server-kit';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runInTenantTx } from '../src/index.js';
import { ORG_A, startDb, type TestDb } from './support.js';

let db: TestDb;
beforeAll(async () => {
  db = await startDb();
  await db.owner.query(`INSERT INTO gadgets (org_id, name) VALUES ($1,'a1')`, [ORG_A]);
});
afterAll(async () => {
  await db.stop();
});

describe('TEN-02 no tenant context fails closed', () => {
  it('returns zero rows without a tenant', async () => {
    expect((await db.rw.query('SELECT * FROM gadgets')).rows).toEqual([]);
  });

  it('returns zero rows on a reused pooled connection after a tenant tx', async () => {
    const one = createPool(db.rw.options.connectionString as string, { max: 1 });
    try {
      const oneDb = drizzle(one);
      const inTenant = await runInTenantTx(
        oneDb,
        { orgId: ORG_A, userId: ORG_A },
        async (tx) => (await tx.execute(sql`SELECT * FROM gadgets`)).rows,
      );
      expect(inTenant).toHaveLength(1);
      // Same single connection: the transaction-local setting must be gone ('' or unset), not leaked.
      expect((await one.query('SELECT * FROM gadgets')).rows).toEqual([]);
      expect((await one.query(`SELECT current_setting('app.org_id', true) AS v`)).rows[0].v).toBe(
        '',
      );
    } finally {
      await one.end();
    }
  });

  it('app_rw cannot switch row security off', async () => {
    const client = await db.rw.connect();
    try {
      await client.query('SET row_security = off');
      await expect(client.query('SELECT * FROM gadgets')).rejects.toThrow(/row-level security/);
    } finally {
      client.release(true);
    }
  });

  it('app_rw cannot read password_hash, and a star select on users fails', async () => {
    await expect(db.rw.query('SELECT password_hash FROM users')).rejects.toThrow(
      /permission denied/,
    );
    await expect(db.rw.query('SELECT * FROM users')).rejects.toThrow(/permission denied/);
    await expect(db.rw.query('SELECT id, email FROM users')).resolves.toBeDefined();
  });
});
