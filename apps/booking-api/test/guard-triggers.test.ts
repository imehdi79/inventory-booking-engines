import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { createTestDb, type TestDb } from './support/db.js';
import { buildWorld, Harness, type World } from './support/world.js';

describe('guard triggers: agencies consume counters but never edit ARI', () => {
  let db: TestDb;
  let h: Harness;
  let w: World;

  beforeAll(async () => {
    db = await createTestDb();
    w = await buildWorld(db, { total: 10, allot: 2, releaseDays: 7 });
    h = new Harness(db);
  });
  afterAll(async () => {
    await h.close();
    await db.drop();
  });

  it('an agency session cannot change ARI columns of room_nights or allotment_nights', async () => {
    for (const set of [
      sql`total = total + 1`,
      sql`stop_sell = true`,
      sql`allotted = allotted + 1`,
    ]) {
      await expect(
        h.run(w.x, (tx) => tx.execute(sql`UPDATE room_nights SET ${set}`)),
      ).rejects.toMatchObject({
        cause: { code: '42501' },
      });
    }
    await expect(
      h.run(w.x, (tx) => tx.execute(sql`UPDATE allotment_nights SET allotted = allotted + 1`)),
    ).rejects.toMatchObject({
      cause: { code: '42501' },
    });
    await expect(
      h.run(w.x, (tx) => tx.execute(sql`UPDATE allotment_nights SET released_at = now()`)),
    ).rejects.toMatchObject({
      cause: { code: '42501' },
    });
  });

  it('...but may change the usage counters, and the hotel may change everything', async () => {
    await h.run(w.x, (tx) =>
      tx.execute(
        sql`UPDATE room_nights SET free_held = free_held, free_sold = free_sold WHERE night = '2030-03-01'`,
      ),
    );
    await h.run(w.x, (tx) =>
      tx.execute(sql`UPDATE allotment_nights SET held = 0, sold = 0 WHERE night = '2030-03-01'`),
    );
    await h.run(w.hotel, (tx) =>
      tx.execute(sql`UPDATE room_nights SET total = total + 1 WHERE night = '2030-03-01'`),
    );
    await expect(
      h
        .run(w.hotelB, (tx) => tx.execute(sql`UPDATE room_nights SET total = 99 RETURNING 1`))
        .then((r) => r.rows),
    ).resolves.toHaveLength(20); // its own rows only (hotel B has 20 nights)
  });

  it('an agency without a contract cannot even update', async () => {
    const r = await h.run(w.z, (tx) =>
      tx.execute(sql`UPDATE room_nights SET free_held = 0 RETURNING 1`),
    );
    expect(r.rows).toHaveLength(0);
  });

  it('the sweeper and the release job (no org) pass both guards', async () => {
    h.clock.set('2030-02-25T12:00:00Z');
    await h.hold(w.x, w, { from: 20 - 20, nights: 1 }); // night 0: due for release (night - 7 <= today)
    const held = await h.hold(w.y, w, { from: 10 });
    expect(held.status).toBe('held');
    h.clock.advanceSeconds(3600);
    await expect(h.sweeper.runOnce()).resolves.toMatchObject({ expired: 2 });
    const release = await h.release.runOnce();
    expect(release.released).toBeGreaterThan(0);
    // and a plain job-pool UPDATE of an ARI column goes through: NULL org is not an agency
    await drizzle(h.jobs).execute(
      sql`UPDATE room_nights SET updated_at = now() WHERE night = '2030-03-02'`,
    );
  });
});
