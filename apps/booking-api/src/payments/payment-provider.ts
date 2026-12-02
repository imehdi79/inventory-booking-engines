import type { PaymentToken } from '@repo/contracts';
import { AppError } from '@repo/server-kit';
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import { eq } from 'drizzle-orm';
import type { Pool } from 'pg';
import { pspCharges } from '../db/schema.js';

export interface ChargeRequest {
  bookingId: string;
  amountMinor: number;
  currency: string;
  token: PaymentToken;
}

export const PSP_POOL: unique symbol = Symbol('PSP_POOL');

/**
 * Fake payment provider (CONTRACT 5.5). It owns its own small pool and autocommit statements, so a recorded charge
 * survives the confirm transaction rolling back, and confirm never waits for a second connection from the request
 * pool it already holds one of.
 */
export class PaymentProvider {
  private readonly db: NodePgDatabase;

  constructor(
    pool: Pool,
    private readonly timeoutMs = 3000,
  ) {
    this.db = drizzle(pool);
  }

  /** Idempotent by booking id: an existing charge is returned whatever the token. */
  async charge(req: ChargeRequest): Promise<{ chargeId: string }> {
    let timer: NodeJS.Timeout | undefined;
    const deadline = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new AppError('PAYMENT_TIMEOUT')), this.timeoutMs);
    });
    try {
      return await Promise.race([this.chargeNow(req), deadline]);
    } finally {
      clearTimeout(timer);
    }
  }

  private async chargeNow(req: ChargeRequest): Promise<{ chargeId: string }> {
    const chargeId = `ch_${req.bookingId}`;
    const [existing] = await this.db
      .select({ bookingId: pspCharges.bookingId })
      .from(pspCharges)
      .where(eq(pspCharges.bookingId, req.bookingId));
    if (existing) return { chargeId };
    if (req.token === 'tok_declined') throw new AppError('PAYMENT_DECLINED');
    await this.db
      .insert(pspCharges)
      .values({
        bookingId: req.bookingId,
        amountMinor: req.amountMinor,
        currency: req.currency,
        token: req.token,
      })
      .onConflictDoNothing();
    // The provider recorded the charge but the answer never arrives: the caller sees a timeout.
    if (req.token === 'tok_timeout') throw new AppError('PAYMENT_TIMEOUT');
    return { chargeId };
  }

  /** Number of charges recorded for a booking (tests assert exactly one). */
  async chargeCount(bookingId: string): Promise<number> {
    const rows = await this.db
      .select({ id: pspCharges.bookingId })
      .from(pspCharges)
      .where(eq(pspCharges.bookingId, bookingId));
    return rows.length;
  }
}
