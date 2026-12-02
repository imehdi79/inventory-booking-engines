import { Inject, Injectable } from '@nestjs/common';
import { localDate } from '@repo/contracts';
import { enqueueOutbox, JOBS_DB, runJobTx, type Db } from '@repo/server-kit';
import { sql } from 'drizzle-orm';
import { CLOCK, type Clock } from '../common/actor.js';
import { isReleaseDue, planRelease } from '../domain/allotment-release.js';
import { lockInventory } from '../bookings/inventory.js';

type Candidate = {
  contract_id: string;
  room_type_id: string;
  night: string;
  property_id: string;
  org_id: string;
  release_days: number;
  time_zone: string;
};

/**
 * The only writer of `allotted` after a release (CONTRACT 5.3, A-16). Each run releases unreleased nights that are due
 * and reconciles released nights whose usage dropped (a cancel or expiry), returning the rooms to free sale.
 */
@Injectable()
export class AllotmentReleaseJob {
  constructor(
    @Inject(JOBS_DB) private readonly jobsDb: Db,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  async runOnce(): Promise<{ released: number; reconciled: number }> {
    return runJobTx(this.jobsDb, async (tx) => {
      // One instance releases at a time; others skip this run instead of queueing on the row locks.
      const gate = await tx.execute<{ ok: boolean }>(
        sql`SELECT pg_try_advisory_xact_lock(hashtext('booking.allotment-release')) AS ok`,
      );
      if (!gate.rows[0]?.ok) return { released: 0, reconciled: 0 };
      const now = this.clock.now();
      const iso = now.toISOString();
      const found = await tx.execute<Candidate>(sql`
        SELECT a.contract_id, a.room_type_id, a.night::text AS night, c.property_id, c.org_id, c.release_days, p.time_zone
        FROM allotment_nights a
        JOIN contracts c ON c.id = a.contract_id
        JOIN properties p ON p.id = c.property_id
        WHERE (a.released_at IS NULL AND a.night - c.release_days <= (${iso}::timestamptz AT TIME ZONE p.time_zone)::date)
           OR (a.released_at IS NOT NULL AND a.allotted > a.sold + a.held)
        LIMIT 1000`);
      if (found.rows.length === 0) return { released: 0, reconciled: 0 };

      // room_nights first, then allotment_nights, each in one ordered query (ADR-004).
      const locked = await lockInventory(
        tx,
        found.rows.map((r) => ({
          roomTypeId: r.room_type_id,
          contractId: r.contract_id,
          night: r.night,
        })),
      );
      const meta = new Map(
        found.rows.map((r) => [`${r.contract_id}|${r.room_type_id}|${r.night}`, r]),
      );
      const give = new Map<string, { roomTypeId: string; night: string; returned: number }>();
      const touched = new Map<string, { orgId: string; nights: string[] }>();
      let released = 0;
      let reconciled = 0;
      const rows: string[] = [];
      for (const a of locked.allotments) {
        const m = meta.get(`${a.contractId}|${a.roomTypeId}|${a.night}`);
        if (!m) continue;
        const due =
          a.releasedAt === null
            ? isReleaseDue(a.night, m.release_days, localDate(m.time_zone, now))
            : a.allotted > a.sold + a.held;
        if (!due) continue; // changed since the candidate query
        const plan = planRelease(a);
        if (a.releasedAt === null) released++;
        else reconciled++;
        rows.push(`${a.contractId}|${a.roomTypeId}|${a.night}|${plan.newAllotted}`);
        const k = `${a.roomTypeId}|${a.night}`;
        const g = give.get(k) ?? { roomTypeId: a.roomTypeId, night: a.night, returned: 0 };
        g.returned += plan.returned;
        give.set(k, g);
        const t = touched.get(m.property_id) ?? { orgId: m.org_id, nights: [] };
        t.nights.push(a.night);
        touched.set(m.property_id, t);
      }
      if (rows.length === 0) return { released: 0, reconciled: 0 };
      await tx.execute(sql`
        UPDATE allotment_nights a
        SET allotted = d.new_allotted, released_at = COALESCE(a.released_at, ${iso}::timestamptz)
        FROM (VALUES ${sql.join(
          rows.map((r) => {
            const [c, rt, n, v] = r.split('|');
            return sql`(${c}::uuid, ${rt}::uuid, ${n}::date, ${v}::int)`;
          }),
          sql`, `,
        )}) AS d(contract_id, room_type_id, night, new_allotted)
        WHERE a.contract_id = d.contract_id AND a.room_type_id = d.room_type_id AND a.night = d.night`);
      const returns = [...give.values()].filter((g) => g.returned > 0);
      if (returns.length > 0)
        await tx.execute(sql`
          UPDATE room_nights r SET allotted = r.allotted - d.returned, updated_at = ${iso}::timestamptz
          FROM (VALUES ${sql.join(
            returns.map((g) => sql`(${g.roomTypeId}::uuid, ${g.night}::date, ${g.returned}::int)`),
            sql`, `,
          )}) AS d(room_type_id, night, returned)
          WHERE r.room_type_id = d.room_type_id AND r.night = d.night`);
      for (const [propertyId, t] of touched) {
        const sorted = [...t.nights].sort();
        await enqueueOutbox(tx, {
          orgId: t.orgId,
          type: 'ari.updated',
          aggregateType: 'property',
          aggregateId: propertyId,
          payload: {
            propertyId,
            from: sorted[0],
            to: sorted[sorted.length - 1],
            fields: ['allotment'],
            reason: 'release',
          },
        });
      }
      return { released, reconciled };
    });
  }
}
