import type { Tx } from './db.js';

export type ClaimResult =
  | { kind: 'claimed'; lockToken: string }
  | { kind: 'replay'; status: number; body: unknown }
  | { kind: 'in_progress' }
  | { kind: 'mismatch' };

/** Storage primitives for idempotency keys. The orchestration lives in TenantRequestInterceptor (CONTRACT section 3). */
export const idempotencyStore = {
  /** INSERT ... ON CONFLICT DO NOTHING, else read the row and classify it. `lockMs` default 60 000. */
  claim(
    _tx: Tx,
    _a: { orgId: string; userId: string; key: string; requestHash: string; lockMs?: number },
  ): Promise<ClaimResult> {
    throw new Error('not implemented');
  },
  /** Marks the key completed with the stored response. false when the lock token no longer matches. */
  complete(
    _tx: Tx,
    _a: { orgId: string; key: string; lockToken: string; status: number; body: unknown },
  ): Promise<boolean> {
    throw new Error('not implemented');
  },
  /** Deletes the key row (WHERE lock_token = mine) so a retry re-executes. */
  release(_tx: Tx, _a: { orgId: string; key: string; lockToken: string }): Promise<void> {
    throw new Error('not implemented');
  },
  /** Deletes expired keys, on the jobs pool. Returns the number deleted. */
  purgeExpired(_jobsTx: Tx): Promise<number> {
    throw new Error('not implemented');
  },
};
