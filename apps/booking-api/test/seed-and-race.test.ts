import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { addDays, localDate } from '@repo/contracts';
import { sql } from 'drizzle-orm';
import { AvailabilityService } from '../src/availability/availability.service.js';
import { systemClock, type Actor } from '../src/common/actor.js';
import { RaceService } from '../src/demo/race.service.js';
import type { BookingConfig } from '../src/config.js';
import { seedDatabase } from '../src/seed/seed.js';
import { ORG, PROPERTY, USER } from '../src/seed/ids.js';
import { createTestDb, type TestDb } from './support/db.js';
import { inventoryCounterMismatches } from './support/integrity.js';
import { Harness } from './support/world.js';

const maya: Actor = {
  orgId: ORG.bluefin,
  userId: USER.maya,
  orgKind: 'agency',
  roles: ['agency_manager'],
};
const alex: Actor = {
  orgId: ORG.bluefin,
  userId: USER.alex,
  orgKind: 'agency',
  roles: ['agency_agent'],
};
const hana: Actor = {
  orgId: ORG.larkspur,
  userId: USER.hana,
  orgKind: 'hotel_group',
  roles: ['hotel_admin'],
};

describe('seed and race demo', () => {
  let db: TestDb;
  let h: Harness;
  let race: RaceService;

  beforeAll(async () => {
    process.env.DEMO_MODE = 'true';
    db = await createTestDb();
    await seedDatabase({ ownerUrl: db.ownerUrl, rwUrl: db.rwUrl });
    h = new Harness(db);
    h.clock.t = new Date(); // the seed is relative to the real date
    race = new RaceService(
      { DATABASE_URL: db.rwUrl, DEMO_MODE: true } as BookingConfig,
      systemClock,
      h.svc,
    );
  });
  afterAll(async () => {
    await race.onModuleDestroy();
    await h.close();
    await db.drop();
  });

  it('seeds the contract data through the real services; counters equal the bookings', async () => {
    const count = async (q: ReturnType<typeof sql>) =>
      (await h.ownerDb.execute<{ n: number }>(q)).rows[0]?.n;
    expect(await count(sql`SELECT count(*)::int AS n FROM users`)).toBe(7);
    expect(
      await count(sql`SELECT count(*)::int AS n FROM bookings WHERE status = 'confirmed'`),
    ).toBe(5);
    expect(
      await count(
        sql`SELECT count(*)::int AS n FROM bookings WHERE status = 'cancelled' AND penalty_net_minor > 0`,
      ),
    ).toBe(1);
    expect(
      await count(
        sql`SELECT total AS n FROM room_nights r JOIN room_types t ON t.id = r.room_type_id WHERE t.code = 'STD' AND r.property_id = ${PROPERTY.quay}::uuid LIMIT 1`,
      ),
    ).toBe(60);
    expect(await inventoryCounterMismatches(h.ownerDb)).toEqual([]);
  });

  it('"Try this" step 1: Alex searches Quay from next Friday; STE shows STOP_SELL, sell prices only', async () => {
    const today = localDate('Europe/Lisbon', new Date());
    let friday = addDays(today, 1);
    while (new Date(`${friday}T00:00:00Z`).getUTCDay() !== 5) friday = addDays(friday, 1);
    const res = await h.run(alex, (tx) =>
      new AvailabilityService().search(tx, alex, {
        propertyId: PROPERTY.quay,
        checkIn: friday,
        checkOut: addDays(friday, 2),
        rooms: 1,
      }),
    );
    const ste = res.options.filter((o) => o.roomTypeName === 'Suite');
    expect(ste.every((o) => o.reasons.includes('STOP_SELL'))).toBe(true);
    const std = res.options.find(
      (o) => o.roomTypeName === 'Standard Double' && o.ratePlanCode === 'BAR',
    );
    expect(std).toMatchObject({ bookable: true });
  });

  it('the Pines chalet is sold out on today + 7 (real bookings)', async () => {
    const d = addDays(localDate('Europe/Vienna', new Date()), 7);
    const res = await h.run(maya, (tx) =>
      new AvailabilityService().search(tx, maya, {
        propertyId: PROPERTY.pines,
        checkIn: d,
        checkOut: addDays(d, 1),
        rooms: 1,
      }),
    );
    expect(
      res.options
        .filter((o) => o.roomTypeName === 'Chalet Suite')
        .every((o) => o.reasons.includes('NO_AVAILABILITY')),
    ).toBe(true);
  });

  it('race demo (agency caller): 50 holds for 5 rooms, exactly 5 succeed, then it cleans up', async () => {
    const r = await race.race(maya, { attempts: 50, rooms: 5 });
    expect(r).toMatchObject({ succeeded: 5, expected: 5 });
    expect(r.attempts).toHaveLength(50);
    expect(r.attempts.filter((a) => !a.ok).every((a) => a.code === 'NO_AVAILABILITY')).toBe(true);
    const left = await h.ownerDb.execute<{ n: number }>(
      sql`SELECT count(*)::int AS n FROM bookings WHERE sandbox AND status = 'held'`,
    );
    expect(left.rows[0]?.n).toBe(0);
    expect(await inventoryCounterMismatches(h.ownerDb)).toEqual([]);
  });

  it('race demo (hotel caller) books as the free-sale agency; sandbox rows stay hidden from lists', async () => {
    const r = await race.race(hana, { attempts: 12, rooms: 3 });
    expect(r).toMatchObject({ succeeded: 3, expected: 3 });
    const list = await h.run(hana, (tx) => h.queries.list(tx, hana, { limit: 200 }));
    expect(list.items.every((b) => !b.guestName.startsWith('Race guest'))).toBe(true);
    const props = await h.run(maya, (tx) =>
      tx.execute<{ n: number }>(sql`SELECT count(*)::int AS n FROM room_types WHERE sandbox`),
    );
    expect(props.rows[0]?.n).toBeGreaterThan(0); // present (A-17), hidden by the list queries
  });

  it('demo reset: truncate then seed again leaves a consistent database', async () => {
    await h.ownerDb.execute(
      sql`TRUNCATE booking_events, booking_nights, bookings, allotment_nights, contracts, rate_plan_nights, room_nights, rate_plans, room_types, properties, agency_settings, psp_charges, channel_inbox, idempotency_keys, outbox_deliveries, outbox_events, role_assignments, users, organizations CASCADE`,
    );
    await seedDatabase({ ownerUrl: db.ownerUrl, rwUrl: db.rwUrl });
    expect(await inventoryCounterMismatches(h.ownerDb)).toEqual([]);
  });
});
