import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import { createTestDb, type TestDb } from './support/db.js';
import { buildWorld, Harness, type World } from './support/world.js';

describe('BKG-10 a hotel group sees bookings at its properties, an agency only its own', () => {
  let db: TestDb;
  let h: Harness;
  let w: World;
  const ids: Record<'x' | 'y', string[]> = { x: [], y: [] };

  beforeAll(async () => {
    db = await createTestDb();
    w = await buildWorld(db, { total: 10 });
    h = new Harness(db);
    for (let i = 0; i < 2; i++) ids.x.push((await h.hold(w.x, w, { from: i })).id);
    ids.y.push((await h.hold(w.y, w, { from: 5 })).id);
  });
  afterAll(async () => {
    await h.close();
    await db.drop();
  });

  const listIds = async (who: typeof w.x) =>
    (await h.run(who, (tx) => h.queries.list(tx, who, { limit: 50 }))).items
      .map((b) => b.id)
      .sort();

  it('each side sees exactly its rows', async () => {
    expect(await listIds(w.hotel)).toEqual([...ids.x, ...ids.y].sort());
    expect(await listIds(w.x)).toEqual([...ids.x].sort());
    expect(await listIds(w.y)).toEqual([...ids.y]);
    expect(await listIds(w.hotelB)).toEqual([]);
    expect(await listIds(w.z)).toEqual([]);
  });

  it('raw SQL without a WHERE clause sees the same rows, children included', async () => {
    for (const [who, n] of [
      [w.hotel, 3],
      [w.x, 2],
      [w.y, 1],
      [w.hotelB, 0],
      [w.z, 0],
    ] as const) {
      const rows = await h.run(who, async (tx) => ({
        b: (await tx.execute<{ n: number }>(sql`SELECT count(*)::int AS n FROM bookings`)).rows[0]
          ?.n,
        nights: (
          await tx.execute<{ n: number }>(sql`SELECT count(*)::int AS n FROM booking_nights`)
        ).rows[0]?.n,
        events: (
          await tx.execute<{ n: number }>(sql`SELECT count(*)::int AS n FROM booking_events`)
        ).rows[0]?.n,
      }));
      expect(rows).toEqual({ b: n, nights: n, events: n });
    }
  });

  it('another agency cannot read, cancel or detail a booking; an agency cannot book without a contract', async () => {
    await expect(h.run(w.y, (tx) => h.queries.detail(tx, ids.x[0] ?? ''))).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
    await expect(h.run(w.y, (tx) => h.svc.cancel(tx, w.y, ids.x[0] ?? ''))).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
    await expect(h.hold(w.z, w)).rejects.toMatchObject({ code: 'NOT_FOUND' });
    // the INSERT policy itself refuses a booking at a property without a contract
    await expect(
      h.run(w.z, (tx) =>
        tx.execute(sql`INSERT INTO bookings (ref, hotel_org_id, agency_org_id, property_id, room_type_id, rate_plan_id, contract_id,
          check_in, check_out, rooms, guest_name, status, hold_expires_at, currency, price_total_minor, net_total_minor,
          sell_total_minor, created_by)
          SELECT 'BK-HACK', ${w.ids.hotelA}::uuid, ${w.ids.agencyZ}::uuid, ${w.ids.property}::uuid, ${w.ids.roomType}::uuid,
          ${w.ids.bar}::uuid, ${w.ids.contractX}::uuid, '2030-03-01', '2030-03-02', 1, 'x', 'held', now(), 'EUR', 1, 1, 1, gen_random_uuid()`),
      ),
    ).rejects.toThrow();
  });

  it('the hotel sees the agency name through the contract; unrelated orgs see nothing', async () => {
    const hotelOrgs = await h.run(w.hotel, (tx) =>
      tx.execute<{ name: string }>(sql`SELECT name FROM organizations ORDER BY name`),
    );
    expect(hotelOrgs.rows.map((r) => r.name)).toEqual(['Agency X', 'Agency Y', 'Hotel A']);
    const zOrgs = await h.run(w.z, (tx) =>
      tx.execute<{ name: string }>(sql`SELECT name FROM organizations`),
    );
    expect(zOrgs.rows.map((r) => r.name)).toEqual(['Agency Z']);
  });
});
