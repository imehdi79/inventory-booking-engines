import { sql } from 'drizzle-orm';
import { runWithTx } from './context.js';
import type { Db, Tx } from './types.js';

/**
 * BEGIN; set_config('app.org_id' / 'app.user_id', ..., true); fn; COMMIT. Binds `currentTx()` inside `fn`.
 * `is_local = true` scopes the settings to this transaction, so a pooled connection never leaks a tenant.
 */
export function runInTenantTx<T>(
  db: Db,
  ctx: { orgId: string; userId: string },
  fn: (tx: Tx) => Promise<T>,
): Promise<T> {
  return db.transaction(async (tx) => {
    await tx.execute(
      sql`SELECT set_config('app.org_id', ${ctx.orgId}, true), set_config('app.user_id', ${ctx.userId}, true)`,
    );
    return runWithTx(tx, () => fn(tx));
  });
}
