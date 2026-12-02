import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestDb, type TestDb } from './helpers/db.js';
import {
  addDaysIso,
  createWorld,
  integrityMismatches,
  services,
  type World,
} from './helpers/world.js';

describe('INV-07 transfers conserve quantity', () => {
  let db: TestDb;
  let w: World;
  beforeAll(async () => {
    db = await createTestDb();
    w = await createWorld(db);
    const a = w.actor();
    await w.tx(a, async (tx) => {
      for (const [code, days, qty] of [
        ['N', 10, 10],
        ['L', 100, 30],
      ] as const)
        await services.stock.receive(tx, a, {
          itemId: w.lotted,
          warehouseId: w.whA,
          qty,
          unitCostMinor: 100,
          lot: { code, expiryDate: addDaysIso(days) },
        });
    });
  });
  afterAll(async () => db.close());

  const onBooks = async () =>
    (
      await db.owner.query<{ q: number }>('select qty_on_books as q from items where id = $1', [
        w.lotted,
      ])
    ).rows[0]?.q;
  const onHand = async (wh: string) =>
    Number(
      (
        await db.owner.query<{ q: string }>(
          'select coalesce(sum(on_hand), 0) as q from stock_balances where item_id = $1 and warehouse_id = $2',
          [w.lotted, wh],
        )
      ).rows[0]?.q,
    );

  it('INV-07 ship, in-transit value, receive: nothing is lost or created', async () => {
    const a = w.actor();
    const t = await w.tx(a, (tx) =>
      services.transfers.ship(tx, a, {
        itemId: w.lotted,
        fromWarehouseId: w.whA,
        toWarehouseId: w.whB,
        qty: 25,
      }),
    );
    expect(t.lots.map((l) => [l.lotCode, l.qty])).toEqual([
      ['N', 10],
      ['L', 15],
    ]);
    expect(await onBooks()).toBe(40); // in transit still counts
    expect(await onHand(w.whA)).toBe(15);
    expect(await onHand(w.whB)).toBe(0);
    const during = await w.tx(a, (tx) => services.valuation.valuation(tx));
    expect(during.inTransit.amountMinor).toBe(2500);
    expect(during.total.amountMinor).toBe(4000);
    expect(await integrityMismatches(w, a)).toEqual([]);

    const b = w.actor();
    const received = await w.tx(b, (tx) => services.transfers.receive(tx, b, t.transfer.id));
    expect(received.transfer.status).toBe('received');
    expect(await onHand(w.whB)).toBe(25);
    expect(await onBooks()).toBe(40);
    const { rows } = await db.owner.query<{ s: string }>(
      "select sum(qty) as s from stock_movements where reference_type = 'transfer'",
    );
    expect(Number(rows[0]?.s)).toBe(0);
    expect((await w.tx(a, (tx) => services.valuation.valuation(tx))).inTransit.amountMinor).toBe(0);
    await expect(
      w.tx(b, (tx) => services.transfers.receive(tx, b, t.transfer.id)),
    ).rejects.toMatchObject({ code: 'INVALID_TRANSITION' });
    await expect(
      w.tx(b, (tx) => services.transfers.cancel(tx, b, t.transfer.id)),
    ).rejects.toMatchObject({ code: 'INVALID_TRANSITION' });
  });

  it('INV-07 cancelling puts the same lots back at the source', async () => {
    const a = w.actor();
    const before = await onHand(w.whA);
    const t = await w.tx(a, (tx) =>
      services.transfers.ship(tx, a, {
        itemId: w.lotted,
        fromWarehouseId: w.whA,
        toWarehouseId: w.whB,
        qty: 5,
      }),
    );
    expect(await onHand(w.whA)).toBe(before - 5);
    await w.tx(a, (tx) => services.transfers.cancel(tx, a, t.transfer.id));
    expect(await onHand(w.whA)).toBe(before);
    expect(await integrityMismatches(w, a)).toEqual([]);
  });

  it('INV-07 shipping more than is available fails', async () => {
    const a = w.actor();
    await expect(
      w.tx(a, (tx) =>
        services.transfers.ship(tx, a, {
          itemId: w.lotted,
          fromWarehouseId: w.whA,
          toWarehouseId: w.whB,
          qty: 999,
        }),
      ),
    ).rejects.toMatchObject({ code: 'INSUFFICIENT_STOCK' });
  });
});
