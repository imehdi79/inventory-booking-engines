import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runInTenantTx } from '../src/index.js';
import { ORG_A, ORG_B, startDb, type TestDb } from './support.js';

let db: TestDb;
const as = (orgId: string) => ({ orgId, userId: '00000000-0000-4000-8000-0000000000aa' });
const countAll = async (table: string) =>
  Number((await db.owner.query(`SELECT count(*) AS n FROM ${table}`)).rows[0].n);

beforeAll(async () => {
  db = await startDb();
});
afterAll(async () => {
  await db.stop();
});

describe('TEN-01 RLS isolation (raw SQL, no WHERE)', () => {
  beforeAll(async () => {
    await db.owner.query(
      `INSERT INTO gadgets (org_id, name) VALUES ($1,'a1'),($1,'a2'),($2,'b1'),($2,'b2'),($2,'b3')`,
      [ORG_A, ORG_B],
    );
    await db.owner.query(
      `INSERT INTO organizations (id, name, kind) VALUES ($1,'A','company'),($2,'B','company')`,
      [ORG_A, ORG_B],
    );
  });

  it('org A reads only its own rows', async () => {
    const rows = await runInTenantTx(
      db.rwDb,
      as(ORG_A),
      async (tx) => (await tx.execute(sql`SELECT * FROM gadgets`)).rows,
    );
    expect(rows.map((r) => r.name).sort()).toEqual(['a1', 'a2']);
    const orgs = await runInTenantTx(
      db.rwDb,
      as(ORG_A),
      async (tx) => (await tx.execute(sql`SELECT id FROM organizations`)).rows,
    );
    expect(orgs).toEqual([{ id: ORG_A }]);
  });

  it('org A cannot update org B rows', async () => {
    const res = await runInTenantTx(db.rwDb, as(ORG_A), (tx) =>
      tx.execute(sql`UPDATE gadgets SET name = 'hacked'`),
    );
    expect(res.rowCount).toBe(2);
    const b = await db.owner.query(`SELECT name FROM gadgets WHERE org_id = $1`, [ORG_B]);
    expect(b.rows.map((r) => r.name).sort()).toEqual(['b1', 'b2', 'b3']);
  });

  it('org A cannot move a row to org B, nor insert one for it', async () => {
    await expect(
      runInTenantTx(db.rwDb, as(ORG_A), (tx) =>
        tx.execute(sql`UPDATE gadgets SET org_id = ${ORG_B}`),
      ),
    ).rejects.toThrow();
    await expect(
      runInTenantTx(db.rwDb, as(ORG_A), (tx) =>
        tx.execute(sql`INSERT INTO gadgets (org_id, name) VALUES (${ORG_B}, 'x')`),
      ),
    ).rejects.toThrow();
  });

  it('org A cannot delete org B rows', async () => {
    const res = await runInTenantTx(db.rwDb, as(ORG_A), (tx) =>
      tx.execute(sql`DELETE FROM gadgets`),
    );
    expect(res.rowCount).toBe(2);
    expect(await countAll('gadgets')).toBe(3);
  });
});
