import { randomUUID } from 'node:crypto';
import type { Db, Tx } from './db.js';
import { outboxEvents } from './schema.js';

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
  failed: number;
  dead: number;
}

/**
 * Claim in a short tx (SKIP LOCKED, push next_attempt_at by the lease), deliver concurrently with no tx open,
 * then record each result in its own short tx (CONTRACT section 7). Runs on the app_jobs pool.
 */
export abstract class OutboxRelay {
  protected readonly leaseMs: number;

  constructor(
    protected readonly jobsDb: Db,
    protected readonly opts: { batchSize: number; maxAttempts: number; leaseMs?: number },
  ) {
    this.leaseMs = opts.leaseMs ?? 30_000;
  }

  /** Called outside any transaction. */
  protected abstract deliver(event: OutboxRow): Promise<DeliveryResult>;

  runOnce(): Promise<OutboxRelayResult> {
    throw new Error('not implemented');
  }
}
