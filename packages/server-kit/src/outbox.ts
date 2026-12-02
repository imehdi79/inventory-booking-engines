import { randomUUID } from 'node:crypto';
import { Logger } from '@nestjs/common';
import { and, asc, eq, inArray, lte, sql } from 'drizzle-orm';
import { runJobTx, type Db, type Tx } from './db.js';
import { outboxDeliveries, outboxEvents } from './schema.js';

export interface OutboxEventInput {
  orgId: string;
  type: string;
  aggregateType: string;
  aggregateId: string;
  payload: unknown;
}

/**
 * Inserts a pending event in the caller's transaction. The id is generated here and the INSERT has no
 * RETURNING: an agency session may insert a hotel-owned event but can't read it back (CONTRACT section 2.2).
 */
export async function enqueueOutbox(tx: Tx, e: OutboxEventInput): Promise<{ id: string }> {
  const id = randomUUID();
  await tx.insert(outboxEvents).values({
    id,
    orgId: e.orgId,
    type: e.type,
    aggregateType: e.aggregateType,
    aggregateId: e.aggregateId,
    payload: e.payload,
  });
  return { id };
}

export interface OutboxRow {
  id: string;
  /** bigint, as a string. */
  seq: string;
  orgId: string;
  type: string;
  aggregateType: string;
  aggregateId: string;
  payload: unknown;
  attempts: number;
  createdAt: Date;
}

export type DeliveryResult =
  { ok: true; httpStatus?: number } | { ok: false; httpStatus?: number; error: string };

/** Exponential backoff with full jitter: random() x min(max, base x 2^(attempt-1)). Defaults: 1 s base, 5 min cap. */
export function backoffMs(
  attempt: number,
  opts: { baseMs?: number; maxMs?: number; random?: () => number } = {},
): number {
  const { baseMs = 1000, maxMs = 300_000, random = Math.random } = opts;
  const ceiling = Math.min(maxMs, baseMs * 2 ** Math.max(0, attempt - 1));
  return Math.floor(random() * ceiling);
}

export interface OutboxRelayResult {
  claimed: number;
  delivered: number;
  /** Failed attempts that will be retried. */
  failed: number;
  /** Events that reached maxAttempts and are now `dead`. */
  dead: number;
}

/**
 * Claim in a short tx (SKIP LOCKED, push next_attempt_at by the lease), deliver concurrently with no tx open,
 * then record each result in its own short tx (CONTRACT section 7). Runs on the app_jobs pool.
 */
export abstract class OutboxRelay {
  protected readonly leaseMs: number;
  private readonly logger = new Logger(OutboxRelay.name);

  constructor(
    protected readonly jobsDb: Db,
    protected readonly opts: { batchSize: number; maxAttempts: number; leaseMs?: number },
  ) {
    this.leaseMs = opts.leaseMs ?? 30_000;
  }

  /** Called outside any transaction. */
  protected abstract deliver(event: OutboxRow): Promise<DeliveryResult>;

  async runOnce(): Promise<OutboxRelayResult> {
    const rows = await this.claim();
    const out: OutboxRelayResult = { claimed: rows.length, delivered: 0, failed: 0, dead: 0 };
    const outcomes = await Promise.all(rows.map((row) => this.deliverAndRecord(row)));
    for (const o of outcomes) if (o) out[o] += 1;
    return out;
  }

  private claim(): Promise<OutboxRow[]> {
    return runJobTx(this.jobsDb, async (tx) => {
      const e = outboxEvents;
      const picked = await tx
        .select()
        .from(e)
        .where(and(eq(e.status, 'pending'), lte(e.nextAttemptAt, sql`now()`)))
        .orderBy(asc(e.seq))
        .limit(this.opts.batchSize)
        .for('update', { skipLocked: true });
      if (picked.length === 0) return [];
      await tx
        .update(e)
        .set({
          nextAttemptAt: sql`now() + ${Math.trunc(this.leaseMs)}::int * interval '1 millisecond'`,
        })
        .where(
          inArray(
            e.id,
            picked.map((r) => r.id),
          ),
        );
      return picked.map((r): OutboxRow => ({
        id: r.id,
        seq: r.seq.toString(),
        orgId: r.orgId,
        type: r.type,
        aggregateType: r.aggregateType,
        aggregateId: r.aggregateId,
        payload: r.payload,
        attempts: r.attempts,
        createdAt: r.createdAt,
      }));
    });
  }

  /** Delivers one event, then records the result. Returns the counter to bump, or null if recording failed. */
  private async deliverAndRecord(row: OutboxRow): Promise<'delivered' | 'failed' | 'dead' | null> {
    const started = Date.now();
    let result: DeliveryResult;
    try {
      result = await this.deliver(row);
    } catch (err) {
      result = { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
    const durationMs = Date.now() - started;
    const attempt = row.attempts + 1;
    const outcome = result.ok ? 'delivered' : attempt >= this.opts.maxAttempts ? 'dead' : 'failed';
    try {
      await runJobTx(this.jobsDb, async (tx) => {
        await tx.insert(outboxDeliveries).values({
          orgId: row.orgId,
          eventId: row.id,
          attempt,
          attemptedAt: new Date(started),
          httpStatus: result.httpStatus ?? null,
          error: result.ok ? null : result.error,
          durationMs,
        });
        const e = outboxEvents;
        const base = { attempts: attempt, lastError: result.ok ? null : result.error };
        const patch =
          outcome === 'delivered'
            ? { ...base, status: 'delivered', deliveredAt: sql`now()` }
            : outcome === 'dead'
              ? { ...base, status: 'dead' }
              : {
                  ...base,
                  nextAttemptAt: sql`now() + ${backoffMs(attempt)}::int * interval '1 millisecond'`,
                };
        await tx
          .update(e)
          .set(patch)
          .where(and(eq(e.id, row.id), eq(e.status, 'pending')));
      });
      return outcome;
    } catch (err) {
      // The lease expires and another run re-delivers; receivers dedupe by event id.
      this.logger.error(`Recording outbox event ${row.id} failed: ${String(err)}`);
      return null;
    }
  }
}
