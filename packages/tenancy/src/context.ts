import { AsyncLocalStorage } from 'node:async_hooks';
import { SetMetadata } from '@nestjs/common';
import type { OrgKind, RoleGrant, Tx } from './types.js';

export interface RequestContext {
  requestId: string;
  userId: string;
  orgId: string;
  orgKind: OrgKind;
  name: string;
  roles: RoleGrant[];
}

interface Store {
  requestId?: string;
  ctx?: RequestContext;
  tx?: Tx;
}

const als = new AsyncLocalStorage<Store>();

/** Runs `fn` with `ctx` bound; a tx bound by an outer scope is kept. */
export function runWithContext<T>(ctx: RequestContext, fn: () => T): T {
  return als.run({ ...als.getStore(), ctx }, fn);
}

/** Internal: RequestIdMiddleware wraps the whole request in a store, so later guards can bind into it. */
export function runWithRequestId<T>(requestId: string, fn: () => T): T {
  return als.run({ requestId }, fn);
}

/** Internal: AuthGuard binds the caller into the request's store (for logs); a no-op outside a request. */
export function bindRequestContext(ctx: RequestContext): void {
  const store = als.getStore();
  if (store) store.ctx = ctx;
}

/** Ids for every log line (registered with server-kit's setLogContextProvider). */
export function currentLogContext(): { requestId?: string; orgId?: string; userId?: string } {
  const store = als.getStore();
  const requestId = store?.ctx?.requestId ?? store?.requestId;
  return {
    ...(requestId && { requestId }),
    ...(store?.ctx && { orgId: store.ctx.orgId, userId: store.ctx.userId }),
  };
}

/** Internal: binds the transaction for `currentTx()` (used by runInTenantTx and TenantRequestInterceptor). */
export function runWithTx<T>(tx: Tx, fn: () => T): T {
  return als.run({ ...als.getStore(), tx }, fn);
}

export function tryGetRequestContext(): RequestContext | undefined {
  return als.getStore()?.ctx;
}

export function getRequestContext(): RequestContext {
  const ctx = tryGetRequestContext();
  if (!ctx) throw new Error('No request context: called outside runWithContext');
  return ctx;
}

/** The transaction bound by TenantRequestInterceptor or runInTenantTx. */
export function currentTx(): Tx {
  const tx = als.getStore()?.tx;
  if (!tx) throw new Error('No transaction bound: called outside runInTenantTx');
  return tx;
}

export const NO_REQUEST_TX_KEY = 'tenancy:noRequestTx';

/** Route opens its own transactions: no request tx, no idempotency. Pair with `@SkipIdempotency()`. Metadata only. */
export function NoRequestTx(): MethodDecorator {
  return SetMetadata(NO_REQUEST_TX_KEY, true);
}
