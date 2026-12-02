import {
  Inject,
  Injectable,
  type CallHandler,
  type ExecutionContext,
  type NestInterceptor,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import {
  AppError,
  IDEMPOTENCY_HEADER,
  RW_DB,
  SKIP_IDEMPOTENCY_KEY,
  StoredProblemError,
  idempotencyStore,
  requestHash,
  toProblem,
  withRetry,
  type ClaimResult,
} from '@repo/server-kit';
import { from, lastValueFrom, map, type Observable } from 'rxjs';
import { NO_REQUEST_TX_KEY, runWithContext, type RequestContext } from './context.js';
import { SERIALIZE_KEY, applyFieldPolicy } from './field-policy.js';
import { TENANCY_OPTIONS, type TenancyModuleOptions } from './options.js';
import type { TenantRequest } from './request.js';
import { runInTenantTx } from './tenant-tx.js';
import type { Db, Tx } from './types.js';
import type { Response } from 'express';

const KEY_RE = /^[A-Za-z0-9_-]{8,128}$/;

/** Thrown when the idempotency lock was taken over: nothing of ours may be stored or released. */
class LockLost extends AppError {
  constructor() {
    super('REQUEST_IN_PROGRESS');
  }
}

/** One transaction per request, with idempotency for POST (CONTRACT section 3). Outermost interceptor. */
@Injectable()
export class TenantRequestInterceptor implements NestInterceptor {
  constructor(
    @Inject(RW_DB) private readonly db: Db,
    @Inject(Reflector) private readonly reflector: Reflector,
  ) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    return from(this.run(context, next));
  }

  private flag(key: string, context: ExecutionContext): boolean {
    return (
      this.reflector.getAllAndOverride<boolean | undefined>(key, [
        context.getHandler(),
        context.getClass(),
      ]) === true
    );
  }

  private async run(context: ExecutionContext, next: CallHandler): Promise<unknown> {
    const http = context.switchToHttp();
    const req = http.getRequest<TenantRequest>();
    const res = http.getResponse<Response>();
    const rc = req.requestContext;
    const call = (): Promise<unknown> =>
      lastValueFrom(next.handle() as Observable<unknown>, { defaultValue: undefined });
    if (!rc) return call(); // public route: no tenant, no tx
    if (this.flag(NO_REQUEST_TX_KEY, context)) return runWithContext(rc, call);

    const inTx = <T>(fn: (tx: Tx) => Promise<T>): Promise<T> =>
      withRetry(() => runInTenantTx(this.db, rc, (tx) => runWithContext(rc, () => fn(tx))));

    const idempotent = req.method === 'POST' && !this.flag(SKIP_IDEMPOTENCY_KEY, context);
    if (!idempotent) return inTx(call);

    const key = req.headers[IDEMPOTENCY_HEADER];
    if (typeof key !== 'string' || !KEY_RE.test(key))
      throw new AppError('IDEMPOTENCY_KEY_REQUIRED');
    const hash = requestHash({
      method: req.method,
      path: req.path, // the concrete path (with ids), so one key can't replay across resources
      userId: rc.userId,
      body: req.body,
    });
    const claim = await inTx((tx) =>
      idempotencyStore.claim(tx, { orgId: rc.orgId, userId: rc.userId, key, requestHash: hash }),
    );
    if (claim.kind !== 'claimed') return this.unclaimed(claim, res);

    const ids = { orgId: rc.orgId, key, lockToken: claim.lockToken };
    try {
      return await inTx(async (tx) => {
        const body = await call();
        // Same tx as the business effect: both commit, or neither does.
        const ok = await idempotencyStore.complete(tx, {
          ...ids,
          status: res.statusCode,
          body: body === undefined ? null : (JSON.parse(JSON.stringify(body)) as unknown),
        });
        if (!ok) throw new LockLost();
        return body;
      });
    } catch (err) {
      if (!(err instanceof LockLost)) await this.settle(inTx, ids, err, req);
      throw err;
    }
  }

  private unclaimed(claim: Exclude<ClaimResult, { kind: 'claimed' }>, res: Response): unknown {
    if (claim.kind === 'mismatch') throw new AppError('IDEMPOTENCY_KEY_REUSED');
    if (claim.kind === 'in_progress') throw new AppError('REQUEST_IN_PROGRESS');
    res.setHeader('Idempotent-Replayed', 'true');
    if (claim.status >= 400) throw new StoredProblemError(claim.status, claim.body);
    res.status(claim.status);
    return claim.body;
  }

  /**
   * 4xx: store the problem so a retry replays it. 5xx, unknown or VALIDATION_FAILED: free the key,
   * so a retry re-executes (a client may fix a rejected body and reuse its key).
   */
  private async settle(
    inTx: <T>(fn: (tx: Tx) => Promise<T>) => Promise<T>,
    ids: { orgId: string; key: string; lockToken: string },
    err: unknown,
    req: TenantRequest,
  ): Promise<void> {
    const problem = toProblem(err, req.originalUrl.split('?')[0] ?? req.path);
    try {
      if (problem.status < 500 && problem.code !== 'VALIDATION_FAILED') {
        await inTx((tx) =>
          idempotencyStore.complete(tx, { ...ids, status: problem.status, body: problem }),
        );
      } else {
        await inTx((tx) => idempotencyStore.release(tx, ids));
      }
    } catch {
      // The key stays in_progress until its lock expires (60 s); the original error is still returned.
    }
  }
}

/** Serializes the handler result with @Serialize and the field policies, inside the request tx. */
@Injectable()
export class FieldVisibilityInterceptor implements NestInterceptor {
  constructor(
    @Inject(Reflector) private readonly reflector: Reflector,
    @Inject(TENANCY_OPTIONS) private readonly opts: TenancyModuleOptions,
  ) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const meta = this.reflector.get<{ resource: string | null } | undefined>(
      SERIALIZE_KEY,
      context.getHandler(),
    );
    const ctx: RequestContext | undefined = context
      .switchToHttp()
      .getRequest<TenantRequest>().requestContext;
    if (!ctx || !meta?.resource) return next.handle();
    const roles = ctx.roles.map((g) => g.role);
    const resource = meta.resource;
    return next
      .handle()
      .pipe(map((v) => applyFieldPolicy(v, resource, roles, this.opts.fieldPolicies)));
  }
}
