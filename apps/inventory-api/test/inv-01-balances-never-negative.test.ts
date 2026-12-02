import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestDb, type TestDb } from './helpers/db.js';
import { createWorld, integrityMismatches, services, type World } from './helpers/world.js';

describe('INV-01 balances never negative', () => {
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
        qty: 10,
        unitCostMinor: 100,
      }),
    );
  });
  afterAll(async () => db.close());

  it('INV-01 issuing more than on hand fails and changes nothing', async () => {
    const a = w.actor();
    await expect(
      w.tx(a, (tx) =>
        services.stock.issue(tx, a, { itemId: w.plain, warehouseId: w.whA, qty: 11 }),
      ),
    ).rejects.toMatchObject({ code: 'INSUFFICIENT_STOCK' });
    const { rows } = await db.owner.query('select on_hand from stock_balances where item_id = $1', [
      w.plain,
    ]);
    expect(rows[0]).toMatchObject({ on_hand: 10 });
  });

  it('INV-01 reserved stock is not available to issue, and reserved cannot exceed on hand', async () => {
    const a = w.actor();
    await w.tx(a, (tx) =>
      services.reservations.reserve(tx, a, {
        itemId: w.plain,
        warehouseId: w.whA,
        qty: 8,
        salesOrderRef: 'SO-1',
      }),
    );
    await expect(
      w.tx(a, (tx) => services.stock.issue(tx, a, { itemId: w.plain, warehouseId: w.whA, qty: 3 })),
    ).rejects.toMatchObject({ code: 'INSUFFICIENT_STOCK' });
    await expect(
      w.tx(a, (tx) =>
        services.reservations.reserve(tx, a, {
          itemId: w.plain,
          warehouseId: w.whA,
          qty: 3,
          salesOrderRef: 'SO-2',
        }),
      ),
    ).rejects.toMatchObject({ code: 'INSUFFICIENT_STOCK' });
    expect(await integrityMismatches(w, a)).toEqual([]);
  });

  it('INV-01 the CHECK constraints refuse a bad row even for the table owner', async () => {
    for (const set of ['on_hand = -1', 'reserved = -1', 'reserved = on_hand + 1']) {
      await expect(
        db.owner.query(`update stock_balances set ${set} where item_id = $1`, [w.plain]),
      ).rejects.toMatchObject({ code: '23514' });
    }
  });
});
