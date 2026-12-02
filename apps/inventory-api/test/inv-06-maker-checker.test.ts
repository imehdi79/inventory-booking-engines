import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Actor } from '../src/stock/stock-ledger.js';
import { createTestDb, type TestDb } from './helpers/db.js';
import { createWorld, integrityMismatches, services, type World } from './helpers/world.js';

describe('INV-06 maker-checker', () => {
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
        qty: 100,
        unitCostMinor: 1000,
      }),
    );
  });
  afterAll(async () => db.close());

  const request = (who: Actor, qty: number) =>
    w.tx(who, (tx) =>
      services.adjustments.request(tx, who, {
        itemId: w.plain,
        warehouseId: w.whA,
        qty,
        reason: 'count',
      }),
    );

  it('INV-06 a small adjustment posts at once, a large one waits', async () => {
    const maker = w.actor();
    expect((await request(maker, -10)).status).toBe('posted'); // 10,000 <= 50,000
    expect((await request(maker, -60)).status).toBe('pending_approval'); // 60,000
    const { rows } = await db.owner.query('select on_hand from stock_balances where item_id = $1', [
      w.plain,
    ]);
    expect(rows[0]).toMatchObject({ on_hand: 90 }); // the pending one has not moved stock
  });

  it('INV-06 the requester can neither approve nor reject; someone else can approve', async () => {
    const maker = w.actor();
    const checker = w.actor();
    const adj = await request(maker, -60);
    await expect(
      w.tx(maker, (tx) => services.adjustments.approve(tx, maker, adj.id)),
    ).rejects.toMatchObject({ code: 'APPROVER_SAME_AS_REQUESTER' });
    await expect(
      w.tx(maker, (tx) => services.adjustments.reject(tx, maker, adj.id)),
    ).rejects.toMatchObject({ code: 'APPROVER_SAME_AS_REQUESTER' });
    const done = await w.tx(checker, (tx) => services.adjustments.approve(tx, checker, adj.id));
    expect(done).toMatchObject({ status: 'approved', decidedBy: checker.userId });
    await expect(
      w.tx(checker, (tx) => services.adjustments.approve(tx, checker, adj.id)),
    ).rejects.toMatchObject({ code: 'INVALID_TRANSITION' });
    expect(await integrityMismatches(w, checker)).toEqual([]);
  });

  it('INV-06 the database CHECK refuses decided_by = requested_by even for the owner', async () => {
    const adj = await request(w.actor(), -60);
    const err = await db.owner
      .query(
        "update adjustments set status = 'approved', decided_by = requested_by where id = $1",
        [adj.id],
      )
      .catch((e: unknown) => e);
    expect(err).toMatchObject({ code: '23514' });
  });

  it('INV-06 an approval that would drive stock negative fails and stays pending', async () => {
    const checker = w.actor();
    const adj = await request(w.actor(), -200);
    await expect(
      w.tx(checker, (tx) => services.adjustments.approve(tx, checker, adj.id)),
    ).rejects.toMatchObject({ code: 'INSUFFICIENT_STOCK' });
    const { rows } = await db.owner.query('select status from adjustments where id = $1', [adj.id]);
    expect(rows[0]).toMatchObject({ status: 'pending_approval' });
  });
});
