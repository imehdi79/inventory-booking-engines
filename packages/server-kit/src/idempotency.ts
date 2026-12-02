import { randomUUID } from 'node:crypto';
import { and, eq, lt, sql } from 'drizzle-orm';
import type { Tx } from './db.js';
import { idempotencyKeys as t } from './schema.js';

export type ClaimResult =
  | { kind: 'claimed'; lockToken: string }
  | { kind: 'replay'; status: number; body: unknown }
  | { kind: 'in_progress' }
  | { kind: 'mismatch' };

const DEFAULT_LOCK_MS = 60_000;
const msInterval = (ms: number) => sql`${Math.trunc(ms)}::int * interval '1 millisecond'`;

/** Storage primitives for idempotency keys. The orchestration lives in TenantRequestInterceptor (CONTRACT section 3). */
export const idempotencyStore = {
  /** INSERT ... ON CONFLICT DO NOTHING, else read the row and classify it. `lockMs` default 60 000. */
  async claim(
    tx: Tx,
    a: { orgId: string; userId: string; key: string; requestHash: string; lockMs?: number },
  ): Promise<ClaimResult> {
    const lockMs = a.lockMs ?? DEFAULT_LOCK_MS;
    const mine = and(eq(t.orgId, a.orgId), eq(t.key, a.key));
    for (let attempt = 0; attempt < 3; attempt++) {
      await tx.delete(t).where(and(mine, lt(t.expiresAt, sql`now()`)));
      const lockToken = randomUUID();
      const inserted = await tx
        .insert(t)
        .values({
          orgId: a.orgId,
          key: a.key,
          userId: a.userId,
          requestHash: a.requestHash,
          status: 'in_progress',
          lockToken,
          lockedUntil: sql`now() + ${msInterval(lockMs)}`,
          expiresAt: sql`now() + interval '24 hours'`,
        })
        .onConflictDoNothing()
        .returning({ key: t.key });
      if (inserted.length > 0) return { kind: 'claimed', lockToken };

      const [row] = await tx
        .select({
          userId: t.userId,
          requestHash: t.requestHash,
          status: t.status,
          lockToken: t.lockToken,
          responseStatus: t.responseStatus,
          responseBody: t.responseBody,
          locked: sql<boolean>`${t.lockedUntil} > now()`,
        })
        .from(t)
        .where(mine);
      if (!row) continue; // deleted between the two statements: claim again
      if (row.userId !== a.userId || row.requestHash !== a.requestHash) return { kind: 'mismatch' };
      if (row.status === 'completed') {
        return { kind: 'replay', status: row.responseStatus ?? 200, body: row.responseBody };
      }
      if (row.locked) return { kind: 'in_progress' };
      const taken = await tx
        .update(t)
        .set({ lockToken, lockedUntil: sql`now() + ${msInterval(lockMs)}` })
        .where(and(mine, eq(t.lockToken, row.lockToken)))
        .returning({ key: t.key });
      return taken.length > 0 ? { kind: 'claimed', lockToken } : { kind: 'in_progress' };
    }
    return { kind: 'in_progress' };
  },

  /** Marks the key completed with the stored response. false when the lock token no longer matches. */
  async complete(
    tx: Tx,
    a: { orgId: string; key: string; lockToken: string; status: number; body: unknown },
  ): Promise<boolean> {
    const rows = await tx
      .update(t)
      .set({
        status: 'completed',
        responseStatus: a.status,
        responseBody: a.body === undefined ? null : a.body,
      })
      .where(
        and(
          eq(t.orgId, a.orgId),
          eq(t.key, a.key),
          eq(t.lockToken, a.lockToken),
          eq(t.status, 'in_progress'),
        ),
      )
      .returning({ key: t.key });
    return rows.length > 0;
  },

  /** Deletes the key row (WHERE lock_token = mine) so a retry re-executes. */
  async release(tx: Tx, a: { orgId: string; key: string; lockToken: string }): Promise<void> {
    await tx
      .delete(t)
      .where(and(eq(t.orgId, a.orgId), eq(t.key, a.key), eq(t.lockToken, a.lockToken)));
  },

  /** Deletes expired keys, on the jobs pool. Returns the number deleted. */
  async purgeExpired(jobsTx: Tx): Promise<number> {
    const rows = await jobsTx
      .delete(t)
      .where(lt(t.expiresAt, sql`now()`))
      .returning({ key: t.key });
    return rows.length;
  },
};
