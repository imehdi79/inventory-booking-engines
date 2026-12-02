import { Inject, Injectable } from '@nestjs/common';
import { JOBS_DB, runJobTx, type Db } from '@repo/server-kit';
import { and, eq, inArray, lte } from 'drizzle-orm';
import { CLOCK, type Clock } from '../common/actor.js';
import { bookingNights, bookings } from '../db/schema.js';
import { lockInventory, MOVES, moveCounters } from '../bookings/inventory.js';
import { nightUses, recordChange } from '../bookings/booking.service.js';

export const SWEEP_BATCH = 100;

/**
 * Expires held bookings past their TTL (ADR-005). Runs on the app_jobs pool. One transaction per batch: claim with
 * SKIP LOCKED (several instances split the work), lock the union of the nights in the global order, release, mark.
 */
@Injectable()
export class Sweeper {
  constructor(
    @Inject(JOBS_DB) private readonly jobsDb: Db,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  async runOnce(): Promise<{ expired: number }> {
    let expired = 0;
    for (;;) {
      const n = await runJobTx(this.jobsDb, (tx) => this.sweepBatch(tx));
      expired += n;
      if (n < SWEEP_BATCH) return { expired };
    }
  }

  private async sweepBatch(tx: Parameters<Parameters<typeof runJobTx>[1]>[0]): Promise<number> {
    const now = this.clock.now();
    const claimed = await tx
      .select()
      .from(bookings)
      .where(and(eq(bookings.status, 'held'), lte(bookings.holdExpiresAt, now)))
      .orderBy(bookings.holdExpiresAt)
      .limit(SWEEP_BATCH)
      .for('update', { skipLocked: true });
    if (claimed.length === 0) return 0;
    const nights = await tx
      .select()
      .from(bookingNights)
      .where(
        inArray(
          bookingNights.bookingId,
          claimed.map((b) => b.id),
        ),
      );
    const uses = claimed.flatMap((b) =>
      nightUses(
        b,
        nights.filter((n) => n.bookingId === b.id),
      ),
    );
    await lockInventory(tx, uses);
    await moveCounters(tx, uses, MOVES.releaseHeld, now);
    for (const b of claimed) {
      const [updated] = await tx
        .update(bookings)
        .set({ status: 'expired', expiredAt: now })
        .where(eq(bookings.id, b.id))
        .returning();
      await recordChange(tx, {
        booking: updated ?? b,
        type: 'expired',
        from: 'held',
        to: 'expired',
        actorUserId: null,
        outbox: { type: 'booking.expired', payload: { bookingId: b.id, ref: b.ref } },
        at: now,
      });
    }
    return claimed.length;
  }
}
