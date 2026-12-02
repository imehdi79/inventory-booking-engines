import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestDb, type TestDb } from './helpers/db.js';
import {
  addDaysIso,
  createWorld,
  integrityMismatches,
  services,
  type World,
} from './helpers/world.js';

describe('INV-05 FEFO', () => {
  let db: TestDb;
  let w: World;
  beforeAll(async () => {
    db = await createTestDb();
    w = await createWorld(db);
    const x = w.actor();
    await w.tx(x, async (tx) => {
      for (const [code, days, qty] of [
        ['EXP', 30, 40],
        ['NEAR', 10, 10],
        ['LATE', 120, 400],
      ] as const)
        await services.stock.receive(tx, x, {
          itemId: w.lotted,
          warehouseId: w.whA,
          qty,
          unitCostMinor: 180,
          lot: { code, expiryDate: addDaysIso(days) },
        });
    });
    // The lot expires after it was received (the receipt service itself refuses expired lots).
    await db.owner.query("update lots set expiry_date = $1 where code = 'EXP'", [addDaysIso(-5)]);
  });
  afterAll(async () => db.close());

  it('INV-05 a receipt of an already expired lot is refused', async () => {
    const x = w.actor();
    await expect(
      w.tx(x, (tx) =>
        services.stock.receive(tx, x, {
          itemId: w.lotted,
          warehouseId: w.whB,
          qty: 1,
          lot: { code: 'OLD', expiryDate: addDaysIso(-1) },
        }),
      ),
    ).rejects.toMatchObject({ code: 'LOT_EXPIRED' });
  });

  it('INV-05 picks the earliest expiry first, splits across lots and skips the expired one', async () => {
    const x = w.actor();
    const r = await w.tx(x, (tx) =>
      services.stock.issue(tx, x, { itemId: w.lotted, warehouseId: w.whA, qty: 30 }),
    );
    expect(r.picks.map((p) => [p.lotCode, p.qty])).toEqual([
      ['NEAR', 10],
      ['LATE', 20],
    ]);
    expect(r.movements).toHaveLength(2);
  });

  it('INV-05 expired stock is never issued, even when the total on hand would cover it', async () => {
    const x = w.actor();
    // 380 non-expired left plus 40 expired on hand: 400 must fail.
    await expect(
      w.tx(x, (tx) =>
        services.stock.issue(tx, x, { itemId: w.lotted, warehouseId: w.whA, qty: 400 }),
      ),
    ).rejects.toMatchObject({ code: 'INSUFFICIENT_STOCK' });
    const ok = await w.tx(x, (tx) =>
      services.stock.issue(tx, x, { itemId: w.lotted, warehouseId: w.whA, qty: 380 }),
    );
    expect(ok.picks.every((p) => p.lotCode === 'LATE')).toBe(true);
    const { rows } = await db.owner.query(
      "select on_hand from stock_lot_balances b join lots l on l.id = b.lot_id where l.code = 'EXP'",
    );
    expect(rows[0]).toMatchObject({ on_hand: 40 });
    expect(await integrityMismatches(w, x)).toEqual([]);
  });
});
