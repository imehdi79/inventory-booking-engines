import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import { createTestDb, type TestDb } from './support/db.js';
import { inventoryCounterMismatches } from './support/integrity.js';
import { buildWorld, Harness, type World } from './support/world.js';

/**
 * Service level: a 504 rolls the confirm transaction back, the provider has recorded the charge, and a retry
 * confirms without a second charge. The HTTP replay of the stored response is in `e2e.test.ts`.
 */
describe('BKG-05 retrying confirm gives one charge and one confirmation', () => {
  let db: TestDb;
  let h: Harness;
  let w: World;

  beforeAll(async () => {
    db = await createTestDb();
    w = await buildWorld(db, { total: 10 });
    h = new Harness(db);
  });
  afterAll(async () => {
    await h.close();
    await db.drop();
  });

  it('tok_timeout: 504 with the charge recorded, retry confirms, still one charge', async () => {
    const b = await h.hold(w.y, w, { from: 1, nights: 2 });
    await expect(
      h.run(w.y, (tx) => h.svc.confirm(tx, w.y, b.id, 'tok_timeout')),
    ).rejects.toMatchObject({
      code: 'PAYMENT_TIMEOUT',
    });
    expect(await h.payments.chargeCount(b.id)).toBe(1);
    const [still] = (
      await h.run(w.y, (tx) =>
        tx.execute<{ status: string }>(sql`SELECT status FROM bookings WHERE id = ${b.id}::uuid`),
      )
    ).rows;
    expect(still?.status).toBe('held');

    const retried = await h.run(w.y, (tx) => h.svc.confirm(tx, w.y, b.id, 'tok_timeout'));
    expect(retried.status).toBe('confirmed');
    expect(retried.paymentChargeId).toBe(`ch_${b.id}`);
    expect(await h.payments.chargeCount(b.id)).toBe(1);
    expect(await inventoryCounterMismatches(h.ownerDb)).toEqual([]);
  });

  it('tok_declined: 402, nothing charged, the hold stays', async () => {
    const b = await h.hold(w.y, w, { from: 4 });
    await expect(
      h.run(w.y, (tx) => h.svc.confirm(tx, w.y, b.id, 'tok_declined')),
    ).rejects.toMatchObject({
      code: 'PAYMENT_DECLINED',
    });
    expect(await h.payments.chargeCount(b.id)).toBe(0);
  });

  it('two concurrent confirms: one confirmation, one charge (booking row lock)', async () => {
    const b = await h.hold(w.y, w, { from: 6 });
    const results = await Promise.allSettled([
      h.run(w.y, (tx) => h.svc.confirm(tx, w.y, b.id, 'tok_ok')),
      h.run(w.y, (tx) => h.svc.confirm(tx, w.y, b.id, 'tok_ok')),
    ]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const lost = results.find((r): r is PromiseRejectedResult => r.status === 'rejected');
    expect(lost?.reason).toMatchObject({ code: 'INVALID_TRANSITION' });
    expect(await h.payments.chargeCount(b.id)).toBe(1);
  });
});
