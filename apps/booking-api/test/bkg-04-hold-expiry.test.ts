import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import { Sweeper } from '../src/jobs/sweeper.js';
import { drizzle } from 'drizzle-orm/node-postgres';
import { createTestDb, type TestDb } from './support/db.js';
import { inventoryCounterMismatches } from './support/integrity.js';
import { buildWorld, Harness, type World } from './support/world.js';

describe('BKG-04 expired holds release inventory and cannot be confirmed', () => {
  let db: TestDb;
  let h: Harness;
  let w: World;

  beforeAll(async () => {
    db = await createTestDb();
    w = await buildWorld(db, { total: 30, allot: 2 });
    h = new Harness(db, 600);
  });
  afterAll(async () => {
    await h.close();
    await db.drop();
  });

  it('a hold past its TTL cannot be confirmed even before the sweeper runs', async () => {
    const b = await h.hold(w.y, w, { from: 1, nights: 2 });
    h.clock.advanceSeconds(599);
    await h
      .run(w.y, (tx) => h.svc.confirm(tx, w.y, b.id, 'tok_ok'))
      .then(
        () => undefined,
        () => expect.unreachable('still valid at 599 s'),
      );
    const late = await h.hold(w.y, w, { from: 5 });
    h.clock.advanceSeconds(601);
    await expect(
      h.run(w.y, (tx) => h.svc.confirm(tx, w.y, late.id, 'tok_ok')),
    ).rejects.toMatchObject({
      code: 'HOLD_EXPIRED',
    });
    expect(await h.payments.chargeCount(late.id)).toBe(0); // rejected before the provider is called
  });

  it('the sweeper releases the nights, marks expired, writes an event and an outbox row', async () => {
    const [held] = (
      await h.run(w.y, (tx) =>
        tx.execute<{ id: string }>(sql`SELECT id FROM bookings WHERE status = 'held'`),
      )
    ).rows;
    expect(held).toBeDefined();
    const res = await h.sweeper.runOnce();
    expect(res.expired).toBe(1);
    const rows = await h.ownerDb.execute<{ status: string; type: string }>(
      sql`SELECT b.status, e.type FROM bookings b JOIN booking_events e ON e.booking_id = b.id WHERE b.id = ${held?.id}::uuid ORDER BY e.seq`,
    );
    expect(rows.rows).toEqual([
      { status: 'expired', type: 'held' },
      { status: 'expired', type: 'expired' },
    ]);
    const outbox = await h.ownerDb.execute<{ type: string }>(
      sql`SELECT type FROM outbox_events WHERE aggregate_id = ${held?.id}::uuid ORDER BY seq`,
    );
    expect(outbox.rows.map((r) => r.type)).toEqual(['booking.held', 'booking.expired']);
    await expect(
      h.run(w.y, (tx) => h.svc.confirm(tx, w.y, held?.id ?? '', 'tok_ok')),
    ).rejects.toMatchObject({
      code: 'HOLD_EXPIRED',
    });
    expect(await inventoryCounterMismatches(h.ownerDb)).toEqual([]);
  });

  it('two sweepers running at once expire each booking exactly once (SKIP LOCKED)', async () => {
    h.clock.set('2030-02-02T00:00:00Z');
    for (let i = 0; i < 12; i++) await h.hold(i % 2 ? w.x : w.y, w, { from: 10 + (i % 5) });
    h.clock.advanceSeconds(700);
    const second = new Sweeper(drizzle(h.jobs), h.clock);
    const [a, b] = await Promise.all([h.sweeper.runOnce(), second.runOnce()]);
    expect(a.expired + b.expired).toBe(12);
    const ev = await h.ownerDb.execute<{ n: number }>(
      sql`SELECT count(*)::int AS n FROM booking_events WHERE type = 'expired'`,
    );
    expect(ev.rows[0]?.n).toBe(13); // 12 + the one from the previous test
    expect(await inventoryCounterMismatches(h.ownerDb)).toEqual([]);
  });
});
