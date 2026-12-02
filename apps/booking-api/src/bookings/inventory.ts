import type { NightSource } from '@repo/contracts';
import type { Tx } from '@repo/server-kit';
import { sql, type SQL } from 'drizzle-orm';
import { allotmentNights, roomNights } from '../db/schema.js';

export interface NightUse {
  roomTypeId: string;
  contractId: string;
  night: string;
  source: NightSource;
  rooms: number;
}

/** How a booking moves between the counters: hold = {held: +1}, confirm = {held: -1, sold: +1}, ... */
export interface Move {
  held: number;
  sold: number;
}
export const MOVES = {
  hold: { held: 1, sold: 0 },
  confirm: { held: -1, sold: 1 },
  releaseHeld: { held: -1, sold: 0 },
  releaseSold: { held: 0, sold: -1 },
} as const satisfies Record<string, Move>;

const tuples = (rows: SQL[]): SQL => sql.join(rows, sql`, `);

/**
 * Lock order (ADR-004): room_nights by (room_type_id, night), then allotment_nights by
 * (contract_id, room_type_id, night). One ordered query per table over the union of the rows, so a batch
 * (sweeper, release job) never locks booking by booking against the global order.
 */
export async function lockInventory(
  tx: Tx,
  uses: readonly Pick<NightUse, 'roomTypeId' | 'contractId' | 'night'>[],
  opts: { allotments?: 'all' | 'none' } = {},
): Promise<{
  nights: (typeof roomNights.$inferSelect)[];
  allotments: (typeof allotmentNights.$inferSelect)[];
}> {
  if (uses.length === 0) return { nights: [], allotments: [] };
  const rt = [...new Set(uses.map((u) => `${u.roomTypeId}|${u.night}`))];
  const nights = await tx
    .select()
    .from(roomNights)
    .where(
      sql`(${roomNights.roomTypeId}, ${roomNights.night}) IN (${tuples(
        rt.map((k) => {
          const [r, n] = k.split('|');
          return sql`(${r}::uuid, ${n}::date)`;
        }),
      )})`,
    )
    .orderBy(roomNights.roomTypeId, roomNights.night)
    .for('update');
  if (opts.allotments === 'none') return { nights, allotments: [] };
  const ct = [...new Set(uses.map((u) => `${u.contractId}|${u.roomTypeId}|${u.night}`))];
  const allotments = await tx
    .select()
    .from(allotmentNights)
    .where(
      sql`(${allotmentNights.contractId}, ${allotmentNights.roomTypeId}, ${allotmentNights.night}) IN (${tuples(
        ct.map((k) => {
          const [c, r, n] = k.split('|');
          return sql`(${c}::uuid, ${r}::uuid, ${n}::date)`;
        }),
      )})`,
    )
    .orderBy(allotmentNights.contractId, allotmentNights.roomTypeId, allotmentNights.night)
    .for('update');
  return { nights, allotments };
}

/**
 * Applies a counter move for many nights in two statements (rows must already be locked). Free-sale nights move
 * `free_held`/`free_sold`; allotment nights move the contract `held`/`sold`. Never writes `allotted` (CONTRACT 5.3).
 */
export async function moveCounters(
  tx: Tx,
  uses: readonly NightUse[],
  move: Move,
  now: Date,
): Promise<void> {
  const free = new Map<string, { roomTypeId: string; night: string; d: number }>();
  const allot = new Map<
    string,
    { contractId: string; roomTypeId: string; night: string; d: number }
  >();
  for (const u of uses) {
    if (u.source === 'free') {
      const k = `${u.roomTypeId}|${u.night}`;
      const e = free.get(k) ?? { roomTypeId: u.roomTypeId, night: u.night, d: 0 };
      e.d += u.rooms;
      free.set(k, e);
    } else {
      const k = `${u.contractId}|${u.roomTypeId}|${u.night}`;
      const e = allot.get(k) ?? {
        contractId: u.contractId,
        roomTypeId: u.roomTypeId,
        night: u.night,
        d: 0,
      };
      e.d += u.rooms;
      allot.set(k, e);
    }
  }
  if (free.size > 0) {
    const values = tuples(
      [...free.values()].map(
        (e) =>
          sql`(${e.roomTypeId}::uuid, ${e.night}::date, ${e.d * move.held}::int, ${e.d * move.sold}::int)`,
      ),
    );
    await tx.execute(sql`
      UPDATE room_nights r
      SET free_held = r.free_held + d.held, free_sold = r.free_sold + d.sold, updated_at = ${now.toISOString()}::timestamptz
      FROM (VALUES ${values}) AS d(room_type_id, night, held, sold)
      WHERE r.room_type_id = d.room_type_id AND r.night = d.night`);
  }
  if (allot.size > 0) {
    const values = tuples(
      [...allot.values()].map(
        (e) =>
          sql`(${e.contractId}::uuid, ${e.roomTypeId}::uuid, ${e.night}::date, ${e.d * move.held}::int, ${e.d * move.sold}::int)`,
      ),
    );
    await tx.execute(sql`
      UPDATE allotment_nights a
      SET held = a.held + d.held, sold = a.sold + d.sold
      FROM (VALUES ${values}) AS d(contract_id, room_type_id, night, held, sold)
      WHERE a.contract_id = d.contract_id AND a.room_type_id = d.room_type_id AND a.night = d.night`);
  }
}
