import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppError, withRetry } from '@repo/server-kit';
import { createTestDb, type TestDb } from './helpers/db.js';
import { createWorld, integrityMismatches, services, type World } from './helpers/world.js';

describe('INV-04 concurrent issues', () => {
  let db: TestDb;
  let w: World;
  beforeAll(async () => {
    db = await createTestDb();
    w = await createWorld(db);
  });
  afterAll(async () => db.close());

  it('INV-04 concurrent issues for the last K units: exactly K succeed', async () => {
    const actor = w.actor();
    const K = 10;
    await w.tx(actor, (tx) =>
      services.stock.receive(tx, actor, {
        itemId: w.plain,
        warehouseId: w.whA,
        qty: K,
        unitCostMinor: 100,
      }),
    );
    // 50 attempts, each on its own pooled connection (pool max 20).
    const results = await Promise.all(
      Array.from({ length: 50 }, () =>
        withRetry(() =>
          w.tx(actor, (tx) =>
            services.stock.issue(tx, actor, { itemId: w.plain, warehouseId: w.whA, qty: 1 }),
          ),
        ).then(
          () => 'ok',
          (e: unknown) => (e instanceof AppError ? e.code : 'ERR'),
        ),
      ),
    );
    expect(results.filter((r) => r === 'ok')).toHaveLength(K);
    expect(results.filter((r) => r === 'INSUFFICIENT_STOCK')).toHaveLength(40);
    const [bal] = (
      await db.owner.query<{ on_hand: number }>(
        'select on_hand from stock_balances where item_id = $1',
        [w.plain],
      )
    ).rows;
    expect(bal?.on_hand).toBe(0);
    expect(await integrityMismatches(w, actor)).toEqual([]);
  });
});
