import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestDb, type TestDb } from './helpers/db.js';
import {
  addDaysIso,
  createWorld,
  integrityMismatches,
  services,
  type World,
} from './helpers/world.js';

describe('INV-02 balances match the ledger', () => {
  let db: TestDb;
  let w: World;
  beforeAll(async () => {
    db = await createTestDb();
    w = await createWorld(db);
  });
  afterAll(async () => db.close());

  it('INV-02 every kind of movement keeps projections equal to the ledger sum', async () => {
    const a = w.actor();
    const b = w.actor();
    const lot = { code: 'L1', expiryDate: addDaysIso(30) };
    await w.tx(a, async (tx) => {
      const base = { warehouseId: w.whA };
      await services.stock.receive(tx, a, {
        ...base,
        itemId: w.plain,
        qty: 100,
        unitCostMinor: 200,
      });
      await services.stock.receive(tx, a, {
        ...base,
        itemId: w.plain,
        qty: 50,
        unitCostMinor: 260,
      });
      await services.stock.receive(tx, a, {
        ...base,
        itemId: w.lotted,
        qty: 60,
        unitCostMinor: 90,
        lot,
      });
      await services.stock.receive(tx, a, {
        ...base,
        itemId: w.lotted,
        qty: 40,
        lot: { code: 'L2', expiryDate: addDaysIso(90) },
      });
      await services.stock.issue(tx, a, { ...base, itemId: w.lotted, qty: 70 });
    });
    const res = await w.tx(a, (tx) =>
      services.reservations.reserve(tx, a, {
        itemId: w.plain,
        warehouseId: w.whA,
        qty: 30,
        salesOrderRef: 'SO',
      }),
    );
    await w.tx(a, (tx) => services.reservations.fulfil(tx, a, res.id));
    const res2 = await w.tx(a, (tx) =>
      services.reservations.reserve(tx, a, {
        itemId: w.plain,
        warehouseId: w.whA,
        qty: 10,
        salesOrderRef: 'SO2',
      }),
    );
    await w.tx(a, (tx) => services.reservations.release(tx, a, res2.id));
    const t1 = await w.tx(a, (tx) =>
      services.transfers.ship(tx, a, {
        itemId: w.lotted,
        fromWarehouseId: w.whA,
        toWarehouseId: w.whB,
        qty: 20,
      }),
    );
    await w.tx(b, (tx) => services.transfers.receive(tx, b, t1.transfer.id));
    const t2 = await w.tx(a, (tx) =>
      services.transfers.ship(tx, a, {
        itemId: w.plain,
        fromWarehouseId: w.whA,
        toWarehouseId: w.whB,
        qty: 5,
      }),
    );
    await w.tx(a, (tx) => services.transfers.cancel(tx, a, t2.transfer.id));
    await w.tx(a, (tx) =>
      services.adjustments.request(tx, a, {
        itemId: w.plain,
        warehouseId: w.whA,
        qty: -3,
        reason: 'count',
      }),
    );
    expect(await integrityMismatches(w, a)).toEqual([]);
    // Average cost: (100 x 200 + 50 x 260) / 150 = 220 exactly.
    const { rows } = await db.owner.query('select avg_cost from items where id = $1', [w.plain]);
    expect(rows[0]).toMatchObject({ avg_cost: '220.000000' });
  });

  it('INV-02 the integrity check reports a projection that was tampered with', async () => {
    const a = w.actor();
    const bump = (d: number) =>
      db.owner.query(
        'update stock_balances set on_hand = on_hand + $3 where item_id = $1 and warehouse_id = $2',
        [w.plain, w.whA, d],
      );
    await bump(1);
    const mismatches = await integrityMismatches(w, a);
    expect(mismatches).toContainEqual(
      expect.objectContaining({ kind: 'balance', itemId: w.plain, warehouseId: w.whA }),
    );
    await bump(-1);
    expect(await integrityMismatches(w, a)).toEqual([]);
  });
});
