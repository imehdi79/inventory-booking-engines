import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestDb, type TestDb } from './helpers/db.js';
import { createWorld, services, type World } from './helpers/world.js';

describe('INV-03 movements are immutable', () => {
  let db: TestDb;
  let w: World;
  beforeAll(async () => {
    db = await createTestDb();
    w = await createWorld(db);
    const a = w.actor();
    await w.tx(a, (tx) =>
      services.stock.receive(tx, a, {
        itemId: w.plain,
        warehouseId: w.whA,
        qty: 5,
        unitCostMinor: 10,
      }),
    );
  });
  afterAll(async () => db.close());

  it('INV-03 app_rw has no UPDATE or DELETE grant on stock_movements', async () => {
    const upd = await db.rw.query("update stock_movements set note = 'x'").catch((e: unknown) => e);
    expect(upd).toMatchObject({ code: '42501' });
    const del = await db.rw.query('delete from stock_movements').catch((e: unknown) => e);
    expect(del).toMatchObject({ code: '42501' });
  });

  it('INV-03 the trigger stops UPDATE and DELETE even for the owner', async () => {
    for (const stmt of ["update stock_movements set note = 'x'", 'delete from stock_movements']) {
      const err = await db.owner.query(stmt).catch((e: unknown) => e);
      expect(err).toMatchObject({ code: 'P0001', message: 'stock_movements is append-only' });
    }
  });

  it('INV-03 TRUNCATE (demo reset) still works', async () => {
    await db.owner.query('truncate stock_movements');
    const { rows } = await db.owner.query('select count(*)::int as n from stock_movements');
    expect(rows[0]).toMatchObject({ n: 0 });
  });
});
