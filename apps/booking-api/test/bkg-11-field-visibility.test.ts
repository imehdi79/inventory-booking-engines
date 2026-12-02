import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { BOOKING_FIELD_POLICIES } from '@repo/contracts';
import { applyFieldPolicy } from '@repo/tenancy';
import { AvailabilityService } from '../src/availability/availability.service.js';
import { createTestDb, type TestDb } from './support/db.js';
import { buildWorld, Harness, night, type World } from './support/world.js';

const view = (value: unknown, resource: string, role: string): unknown =>
  applyFieldPolicy(value, resource, [role], BOOKING_FIELD_POLICIES);

const keys = (o: object): string[] => Object.keys(o);
const MONEY_KEYS = [
  'priceTotal',
  'netTotal',
  'sellTotal',
  'marginTotal',
  'penaltyNet',
  'penaltySell',
];

describe('BKG-11 field visibility per role', () => {
  let db: TestDb;
  let h: Harness;
  let w: World;
  let detail: Awaited<ReturnType<Harness['queries']['detail']>>;
  let avail: Awaited<ReturnType<AvailabilityService['search']>>;

  beforeAll(async () => {
    db = await createTestDb();
    w = await buildWorld(db, { total: 10 });
    h = new Harness(db);
    const b = await h.hold(w.x, w);
    detail = await h.run(w.x, (tx) => h.queries.detail(tx, b.id));
    avail = await h.run(w.x, (tx) =>
      new AvailabilityService().search(tx, w.x, {
        propertyId: w.ids.property,
        checkIn: night(0),
        checkOut: night(2),
        rooms: 1,
      }),
    );
  });
  afterAll(async () => {
    await h.close();
    await db.drop();
  });

  const booking = (role: string) =>
    view(detail, 'BookingDetail', role) as { booking: object; nights: object[] };

  it('hotel roles never receive sell or margin keys; front_desk receives no money key at all', () => {
    for (const role of ['hotel_admin', 'revenue_manager']) {
      const d = booking(role);
      expect(keys(d.booking)).toEqual(
        expect.arrayContaining(['priceTotal', 'netTotal', 'penaltyNet']),
      );
      expect(keys(d.booking)).not.toEqual(expect.arrayContaining(['sellTotal']));
      for (const k of ['sellTotal', 'marginTotal', 'penaltySell'])
        expect(keys(d.booking)).not.toContain(k);
      for (const n of d.nights)
        for (const k of ['sell', 'margin']) expect(keys(n)).not.toContain(k);
    }
    const desk = booking('front_desk');
    for (const k of MONEY_KEYS) expect(keys(desk.booking)).not.toContain(k);
    for (const n of desk.nights) expect(keys(n)).toEqual(['night', 'source']);
    expect(keys(desk.booking)).toEqual(expect.arrayContaining(['ref', 'guestName', 'status']));
  });

  it('agency_agent sees the sell price only; agency_manager sees net, sell and margin', () => {
    const agent = booking('agency_agent');
    expect(keys(agent.booking).filter((k) => MONEY_KEYS.includes(k) || k === 'priceTotal')).toEqual(
      ['sellTotal', 'penaltySell'],
    );
    for (const n of agent.nights) expect(keys(n).sort()).toEqual(['night', 'sell', 'source']);
    const mgr = booking('agency_manager');
    for (const k of MONEY_KEYS) expect(keys(mgr.booking)).toContain(k);
  });

  it('availability follows the same rules, including nested nights', () => {
    const agent = view(avail, 'AvailabilityResult', 'agency_agent') as {
      options: { nights: object[] }[];
    };
    const first = agent.options[0] as object & { nights: object[] };
    expect(keys(first)).toContain('sellTotal');
    for (const k of ['priceTotal', 'netTotal', 'marginTotal']) expect(keys(first)).not.toContain(k);
    for (const n of first.nights) expect(keys(n)).toEqual(['night', 'sell']);
    const desk = view(avail, 'AvailabilityResult', 'front_desk') as {
      options: { nights: object[] }[];
    };
    for (const k of ['priceTotal', 'netTotal', 'sellTotal', 'marginTotal'])
      expect(keys(desk.options[0] as object)).not.toContain(k);
    for (const n of (desk.options[0] as { nights: object[] }).nights)
      expect(keys(n)).toEqual(['night']);
  });

  it('the hotel search has no sell or margin even before the serializer runs', async () => {
    const hotelSearch = await h.run(w.hotel, (tx) =>
      new AvailabilityService().search(tx, w.hotel, {
        propertyId: w.ids.property,
        checkIn: night(0),
        checkOut: night(1),
        rooms: 1,
      }),
    );
    for (const o of hotelSearch.options) {
      expect(keys(o)).not.toContain('sellTotal');
      for (const n of o.nights) expect(keys(n)).toEqual(['night', 'price']);
    }
  });
});
