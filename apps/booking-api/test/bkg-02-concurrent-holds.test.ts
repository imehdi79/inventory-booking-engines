import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppError } from '@repo/server-kit';
import { sql } from 'drizzle-orm';
import { createTestDb, type TestDb } from './support/db.js';
import { inventoryCounterMismatches } from './support/integrity.js';
import { actor, buildWorld, Harness, night, type World } from './support/world.js';

describe('BKG-02 concurrent holds never overbook', () => {
  let db: TestDb;
  let h: Harness;
  let w: World;

  beforeAll(async () => {
    db = await createTestDb();
    w = await buildWorld(db, { total: 5 });
    h = new Harness(db);
  });
  afterAll(async () => {
    await h.close();
    await db.drop();
  });

  it('30 concurrent one-night holds for the last 5 rooms: exactly 5 succeed', async () => {
    const agents = Array.from({ length: 30 }, (_, i) => (i % 2 ? w.x : w.y));
    const results = await Promise.allSettled(agents.map((a) => h.hold(a, w, { from: 2 })));
    const ok = results.filter((r) => r.status === 'fulfilled');
    const failed = results.filter((r): r is PromiseRejectedResult => r.status === 'rejected');
    expect(ok).toHaveLength(5);
    expect(
      failed.every((r) => r.reason instanceof AppError && r.reason.code === 'NO_AVAILABILITY'),
    ).toBe(true);
    expect(await inventoryCounterMismatches(h.ownerDb)).toEqual([]);
  });

  it('multi-night holds are all or nothing', async () => {
    // Night 10 has 5 rooms; use 4 of them with a one-night hold, leaving 1.
    await Promise.all([1, 2, 3, 4].map(() => h.hold(w.y, w, { from: 10 })));
    // 12 concurrent 3-night holds over nights 9..11: night 10 can serve only one more.
    const results = await Promise.allSettled(
      Array.from({ length: 12 }, () =>
        h.hold(actor(w.ids.agencyY, 'agency', 'agency_manager'), w, { from: 9, nights: 3 }),
      ),
    );
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    // Nights 9 and 11 hold exactly one room each: the losers took nothing.
    const rows = await h.ownerDb.execute<{ free_held: number }>(
      sql`SELECT free_held FROM room_nights WHERE room_type_id = ${w.ids.roomType}::uuid AND night IN (${night(9)}::date, ${night(10)}::date, ${night(11)}::date) ORDER BY night`,
    );
    expect(rows.rows.map((r) => r.free_held)).toEqual([1, 5, 1]);
    expect(await inventoryCounterMismatches(h.ownerDb)).toEqual([]);
  });
});
