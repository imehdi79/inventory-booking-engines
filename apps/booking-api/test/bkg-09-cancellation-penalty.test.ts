import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import { createTestDb, type TestDb } from './support/db.js';
import { buildWorld, Harness, type World } from './support/world.js';

// Check-in night(10) = 2030-03-11. FLEX is free while the property-local date is <= 2030-03-09.
describe('BKG-09 the cancellation penalty follows the plan at the property local date', () => {
  let db: TestDb;
  let h: Harness;
  let w: World;

  beforeAll(async () => {
    db = await createTestDb();
    w = await buildWorld(db, { total: 30 });
    h = new Harness(db);
  });
  afterAll(async () => {
    await h.close();
    await db.drop();
  });

  const quote = (id: string) => h.run(w.x, (tx) => h.svc.quote(tx, id));
  const confirmed = async (o: Parameters<Harness['hold']>[2]) => {
    const b = await h.hold(w.x, w, o);
    await h.run(w.x, (tx) => h.svc.confirm(tx, w.x, b.id, 'tok_ok'));
    return b;
  };

  it('FLEX: free up to 2 days before arrival, then the first night (net and sell)', async () => {
    h.clock.set('2030-03-01T09:00:00Z');
    const b = await confirmed({ from: 10, nights: 3 });
    expect(await quote(b.id)).toMatchObject({
      free: true,
      localDate: '2030-03-01',
      policy: 'FLEX_2D_FIRST_NIGHT',
    });
    h.clock.set('2030-03-09T23:30:00Z'); // Lisbon (UTC+0) is still the 9th
    expect(await quote(b.id)).toMatchObject({ free: true, localDate: '2030-03-09' });
    h.clock.set('2030-03-10T00:30:00Z');
    const q = await quote(b.id);
    // BAR 10000, X discount 1000 -> net 9000, markup 1000 -> sell 9900
    expect(q).toMatchObject({
      free: false,
      localDate: '2030-03-10',
      penaltyNet: { amountMinor: 9000 },
      penaltySell: { amountMinor: 9900 },
    });
    const cancelled = await h.run(w.x, (tx) => h.svc.cancel(tx, w.x, b.id));
    expect(cancelled.penaltyNet?.amountMinor).toBe(9000);
    expect(cancelled.penaltySell?.amountMinor).toBe(9900);
  });

  it('the property time zone decides: the same instant is a different local date in Berlin', async () => {
    h.clock.set('2030-03-01T09:00:00Z');
    const b = await confirmed({ from: 12, nights: 2 }); // check-in 2030-03-13, free until 03-11
    await h.ownerDb.execute(
      sql`UPDATE properties SET time_zone = 'Pacific/Kiritimati' WHERE id = ${w.ids.property}::uuid`,
    );
    h.clock.set('2030-03-11T11:00:00Z'); // UTC+14: already the 12th
    expect(await quote(b.id)).toMatchObject({ free: false, localDate: '2030-03-12' });
    await h.ownerDb.execute(
      sql`UPDATE properties SET time_zone = 'Europe/Lisbon' WHERE id = ${w.ids.property}::uuid`,
    );
    expect(await quote(b.id)).toMatchObject({ free: true, localDate: '2030-03-11' });
  });

  it('NON_REFUNDABLE charges the whole stay; a hold is always free', async () => {
    h.clock.set('2030-03-01T09:00:00Z');
    const b = await confirmed({ from: 16, nights: 2, plan: 'nonref', rooms: 2 });
    // NONREF 9000/night -> net 8100 -> sell 8910; 2 nights x 2 rooms
    expect(await quote(b.id)).toMatchObject({
      free: false,
      penaltyNet: { amountMinor: 8100 * 4 },
      penaltySell: { amountMinor: 8910 * 4 },
    });
    const held = await h.hold(w.x, w, { from: 18, plan: 'nonref' });
    expect(await quote(held.id)).toMatchObject({ free: true, penaltyNet: { amountMinor: 0 } });
  });
});
