import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppError } from '@repo/server-kit';
import { sql } from 'drizzle-orm';
import { AvailabilityService } from '../src/availability/availability.service.js';
import { createTestDb, type TestDb } from './support/db.js';
import { inventoryCounterMismatches } from './support/integrity.js';
import { buildWorld, Harness, night, type World } from './support/world.js';

describe('BKG-01 capacity is never exceeded', () => {
  let db: TestDb;
  let h: Harness;
  let w: World;

  beforeAll(async () => {
    db = await createTestDb();
    w = await buildWorld(db, { total: 4, allot: 2 }); // X: allotment 2, free sale left 2
    h = new Harness(db);
  });
  afterAll(async () => {
    await h.close();
    await db.drop();
  });

  it('the database refuses counters beyond capacity (CHECK constraints)', async () => {
    await expect(
      h.ownerDb.execute(
        sql`UPDATE room_nights SET free_held = 5 WHERE room_type_id = ${w.ids.roomType}::uuid`,
      ),
    ).rejects.toThrow();
    await expect(
      h.ownerDb.execute(
        sql`UPDATE allotment_nights SET held = 3 WHERE contract_id = ${w.ids.contractX}::uuid`,
      ),
    ).rejects.toThrow();
  });

  it('allotment < rooms, free < rooms, sum >= rooms: NO_AVAILABILITY in both search and hold', async () => {
    const search = await h.run(w.x, (tx) =>
      new AvailabilityService().search(tx, w.x, {
        propertyId: w.ids.property,
        checkIn: night(0),
        checkOut: night(1),
        rooms: 3,
      }),
    );
    const bar = search.options.find((o) => o.ratePlanId === w.ids.bar);
    expect(bar).toMatchObject({ bookable: false, reasons: ['NO_AVAILABILITY'], roomsLeft: 2 });
    await expect(h.hold(w.x, w, { rooms: 3 })).rejects.toMatchObject({ code: 'NO_AVAILABILITY' });
  });

  it('mixed run (holds, confirms, cancels, expiry, release) keeps counters equal to the bookings', async () => {
    h.clock.set('2030-02-25T12:00:00Z'); // release_days 7: nights up to 2030-03-04 are due
    const a = await h.hold(w.x, w, { from: 8, nights: 2, rooms: 2 }); // allotment (2 left)
    const b = await h.hold(w.y, w, { from: 8, nights: 2, rooms: 2 }); // free sale
    const c = await h.hold(w.x, w, { from: 0, nights: 2, rooms: 1 }); // allotment, will be due for release
    const d = await h.hold(w.y, w, { from: 12, rooms: 1 });
    await h.run(w.x, (tx) => h.svc.confirm(tx, w.x, a.id, 'tok_ok'));
    await h.run(w.y, (tx) => h.svc.confirm(tx, w.y, b.id, 'tok_ok'));
    await h.run(w.x, (tx) => h.svc.confirm(tx, w.x, c.id, 'tok_ok'));
    await h.run(w.y, (tx) => h.svc.cancel(tx, w.y, b.id));
    h.clock.advanceSeconds(601); // d's hold expires
    await h.sweeper.runOnce();
    expect(await inventoryCounterMismatches(h.ownerDb)).toEqual([]);

    const first = await h.release.runOnce();
    expect(first.released).toBeGreaterThan(0);
    // Cancelling a confirmed booking on a released night leaves allotted > sold + held until the job reconciles it.
    await h.run(w.x, (tx) => h.svc.cancel(tx, w.x, c.id));
    const second = await h.release.runOnce();
    expect(second.reconciled).toBe(2);
    expect(await inventoryCounterMismatches(h.ownerDb)).toEqual([]);
    const rows = await h.ownerDb.execute<{
      night: string;
      total: number;
      allotted: number;
      free_sold: number;
      free_held: number;
    }>(
      sql`SELECT night::text, total, allotted, free_sold, free_held FROM room_nights WHERE room_type_id = ${w.ids.roomType}::uuid`,
    );
    for (const r of rows.rows)
      expect(r.free_sold + r.free_held + r.allotted).toBeLessThanOrEqual(r.total);
    expect(d.status).toBe('held');
    expect(AppError).toBeDefined();
  });
});
