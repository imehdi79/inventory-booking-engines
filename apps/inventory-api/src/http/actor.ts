import { currentTx, getRequestContext } from '@repo/tenancy';
import type { Tx } from '@repo/server-kit';
import type { Actor } from '../stock/stock-ledger.js';

/** The request's transaction and the acting user, for controllers. */
export function requestScope(): { tx: Tx; actor: Actor } {
  const ctx = getRequestContext();
  return { tx: currentTx(), actor: { orgId: ctx.orgId, userId: ctx.userId } };
}
