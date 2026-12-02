import { sql } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';

/**
 * Like the inventory integrity check: the counters must equal the sums over booking_nights of held / confirmed
 * bookings per source, and room_nights.allotted must equal the sum of the allotment rows. Empty array = consistent.
 * Run it through app_owner (it reads every tenant).
 */
export async function inventoryCounterMismatches(db: NodePgDatabase): Promise<string[]> {
  const free = await db.execute<{
    room_type_id: string;
    night: string;
    what: string;
    actual: number;
    expected: number;
  }>(sql`
    WITH use AS (
      SELECT b.room_type_id, bn.night,
             COALESCE(SUM(b.rooms) FILTER (WHERE b.status = 'held'), 0)::int AS held,
             COALESCE(SUM(b.rooms) FILTER (WHERE b.status = 'confirmed'), 0)::int AS sold
      FROM booking_nights bn JOIN bookings b ON b.id = bn.booking_id
      WHERE bn.source = 'free' GROUP BY b.room_type_id, bn.night)
    SELECT r.room_type_id, r.night::text AS night, w.what, w.actual, w.expected
    FROM room_nights r LEFT JOIN use u ON u.room_type_id = r.room_type_id AND u.night = r.night
    CROSS JOIN LATERAL (VALUES ('free_held', r.free_held, COALESCE(u.held, 0)),
                               ('free_sold', r.free_sold, COALESCE(u.sold, 0))) AS w(what, actual, expected)
    WHERE w.actual <> w.expected`);
  const allot = await db.execute<{
    contract_id: string;
    night: string;
    what: string;
    actual: number;
    expected: number;
  }>(sql`
    WITH use AS (
      SELECT b.contract_id, b.room_type_id, bn.night,
             COALESCE(SUM(b.rooms) FILTER (WHERE b.status = 'held'), 0)::int AS held,
             COALESCE(SUM(b.rooms) FILTER (WHERE b.status = 'confirmed'), 0)::int AS sold
      FROM booking_nights bn JOIN bookings b ON b.id = bn.booking_id
      WHERE bn.source = 'allotment' GROUP BY b.contract_id, b.room_type_id, bn.night)
    SELECT a.contract_id, a.night::text AS night, w.what, w.actual, w.expected
    FROM allotment_nights a
    LEFT JOIN use u ON u.contract_id = a.contract_id AND u.room_type_id = a.room_type_id AND u.night = a.night
    CROSS JOIN LATERAL (VALUES ('held', a.held, COALESCE(u.held, 0)), ('sold', a.sold, COALESCE(u.sold, 0))) AS w(what, actual, expected)
    WHERE w.actual <> w.expected`);
  const carve = await db.execute<{
    room_type_id: string;
    night: string;
    actual: number;
    expected: number;
  }>(sql`
    SELECT r.room_type_id, r.night::text AS night, r.allotted AS actual, COALESCE(SUM(a.allotted), 0)::int AS expected
    FROM room_nights r LEFT JOIN allotment_nights a ON a.room_type_id = r.room_type_id AND a.night = r.night
    GROUP BY r.room_type_id, r.night, r.allotted HAVING r.allotted <> COALESCE(SUM(a.allotted), 0)`);
  return [
    ...free.rows.map((r) => `room_nights ${r.what} ${r.night}: ${r.actual} != ${r.expected}`),
    ...allot.rows.map((r) => `allotment_nights ${r.what} ${r.night}: ${r.actual} != ${r.expected}`),
    ...carve.rows.map(
      (r) => `room_nights allotted ${r.night}: ${r.actual} != Σ allotment ${r.expected}`,
    ),
  ];
}
