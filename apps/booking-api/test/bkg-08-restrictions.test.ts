import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AriService } from '../src/ari/ari.service.js';
import { AvailabilityService } from '../src/availability/availability.service.js';
import { createTestDb, type TestDb } from './support/db.js';
import { buildWorld, Harness, night, type World } from './support/world.js';

describe('BKG-08 minimum stay, CTA, CTD and stop-sell are enforced', () => {
  let db: TestDb;
  let h: Harness;
  let w: World;
  const ari = new AriService();

  const set = (
    from: number,
    to: number,
    s: Record<string, unknown>,
    ratePlanId: string | undefined = w.ids.bar,
  ) =>
    h.run(w.hotel, (tx) =>
      ari.update(tx, w.hotel, {
        propertyId: w.ids.property,
        roomTypeId: w.ids.roomType,
        ...(ratePlanId ? { ratePlanId } : {}),
        from: night(from),
        to: night(to),
        set: s,
      }),
    );
  const search = (from: number, nights: number) =>
    h.run(w.x, (tx) =>
      new AvailabilityService().search(tx, w.x, {
        propertyId: w.ids.property,
        checkIn: night(from),
        checkOut: night(from + nights),
        rooms: 1,
      }),
    );

  beforeAll(async () => {
    db = await createTestDb();
    w = await buildWorld(db, { total: 10 });
    h = new Harness(db);
    await set(3, 3, { cta: true });
    await set(8, 8, { ctd: true }); // check-out night(8) blocked for departure
    await set(10, 10, { minLos: 3 });
    await set(13, 13, { stopSell: true }, undefined);
  });
  afterAll(async () => {
    await h.close();
    await db.drop();
  });

  const cases: [string, number, number, string[]][] = [
    ['CTA on the arrival night', 3, 2, ['CTA']],
    ['CTD on the departure date', 6, 2, ['CTD']],
    ['minimum length of stay', 10, 2, ['MIN_LOS']],
    ['stop-sell on any night', 12, 2, ['STOP_SELL']],
    ['a free stay', 0, 2, []],
  ];
  for (const [name, from, nights, reasons] of cases) {
    it(`${name}: search and hold agree`, async () => {
      const opt = (await search(from, nights)).options.find((o) => o.ratePlanId === w.ids.bar);
      expect(opt?.reasons).toEqual(reasons);
      expect(opt?.bookable).toBe(reasons.length === 0);
      const held = h.hold(w.x, w, { from, nights });
      if (reasons.length === 0) await expect(held).resolves.toMatchObject({ status: 'held' });
      else
        await expect(held).rejects.toMatchObject({
          code: 'RESTRICTION_VIOLATED',
          extensions: { reasons },
        });
    });
  }

  it('NONREF inherits the parent restrictions and has a derived price', async () => {
    const opt = (await search(3, 2)).options.find((o) => o.ratePlanId === w.ids.nonref);
    expect(opt?.reasons).toEqual(['CTA']);
    expect(opt?.nights[0]?.price?.amountMinor).toBe(9000); // BAR 10000 - 10 %
  });

  it('the derived plan is read-only, capacity cannot drop below usage', async () => {
    await expect(set(0, 1, { priceMinor: 5000 }, w.ids.nonref)).rejects.toMatchObject({
      code: 'DERIVED_RATE_PLAN_READ_ONLY',
    });
    await h.hold(w.x, w, { from: 15, rooms: 4 });
    await expect(set(15, 15, { total: 3 }, undefined)).rejects.toMatchObject({
      code: 'CAPACITY_BELOW_USAGE',
    });
    await expect(set(15, 15, { total: 4 }, undefined)).resolves.toEqual({ nightsChanged: 1 });
  });

  it('a bulk update by weekday touches only those nights', async () => {
    const r = await set(0, 13, { minLos: 1, cta: false }, w.ids.bar);
    expect(r.nightsChanged).toBe(14);
    // BASE 2030-03-01 is a Friday (ISO 5): nights 0, 7 are Fridays.
    const fridays = await h.run(w.hotel, (tx) =>
      ari.update(tx, w.hotel, {
        propertyId: w.ids.property,
        roomTypeId: w.ids.roomType,
        from: night(0),
        to: night(13),
        weekdays: [5],
        set: { stopSell: false },
      }),
    );
    expect(fridays.nightsChanged).toBe(2);
  });
});
