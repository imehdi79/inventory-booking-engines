import {
  Inject,
  Injectable,
  Logger,
  type CanActivate,
  type ExecutionContext,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AppError, APP_CONFIG, IS_PUBLIC_KEY, RW_DB, withRetry } from '@repo/server-kit';
import { verifyToken } from './auth.js';
import { bindRequestContext, type RequestContext } from './context.js';
import { WRITE_POLICY_KEY, unwritableFields } from './field-policy.js';
import { AUTHENTICATED_KEY, CAN_KEY, can, type CanMetadata } from './permissions.js';
import { runInTenantTx } from './tenant-tx.js';
import { isPublicPath, type TenancyConfig, type TenantRequest } from './request.js';
import { TENANCY_OPTIONS, type TenancyModuleOptions } from './options.js';
import type { Db } from './types.js';

const isUuid = (v: unknown): v is string =>
  typeof v === 'string' &&
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);

function isPublicRoute(
  reflector: Reflector,
  context: ExecutionContext,
  req: TenantRequest,
): boolean {
  return (
    isPublicPath(req.path) ||
    reflector.getAllAndOverride<boolean | undefined>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]) === true
  );
}

/** Verifies the JWT, builds the RequestContext. Skips @Public() routes and /health, /ready, /docs, /auth/, /mock-channel/. */
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    @Inject(Reflector) private readonly reflector: Reflector,
    @Inject(APP_CONFIG) private readonly cfg: TenancyConfig,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<TenantRequest>();
    if (isPublicRoute(this.reflector, context, req)) return true;
    const match = /^Bearer (.+)$/.exec(req.headers.authorization ?? '');
    if (!match?.[1]) throw new AppError('UNAUTHENTICATED');
    let ctx: RequestContext;
    try {
      ctx = await verifyToken(match[1], {
        secret: this.cfg.JWT_SECRET,
        issuer: this.cfg.JWT_ISSUER,
      });
    } catch {
      throw new AppError('UNAUTHENTICATED');
    }
    ctx.requestId = req.id ?? '';
    req.requestContext = ctx;
    bindRequestContext(ctx);
    return true;
  }
}

/** Reads @Can / @Authenticated; TenancyModule refuses to start when a non-public route has neither. */
@Injectable()
export class PermissionGuard implements CanActivate {
  private readonly logger = new Logger('PermissionGuard');

  constructor(
    @Inject(Reflector) private readonly reflector: Reflector,
    @Inject(TENANCY_OPTIONS) private readonly opts: TenancyModuleOptions,
    @Inject(RW_DB) private readonly db: Db,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<TenantRequest>();
    if (isPublicRoute(this.reflector, context, req)) return true;
    const ctx = req.requestContext;
    if (!ctx) throw new AppError('UNAUTHENTICATED');
    const handler = context.getHandler();
    if (this.reflector.get<boolean | undefined>(AUTHENTICATED_KEY, handler)) return true;
    const meta = this.reflector.get<CanMetadata | undefined>(CAN_KEY, handler);
    if (!meta) return this.deny(meta, undefined); // unreachable after the startup check; fail closed

    const scope = meta.scope
      ? { type: meta.scope.scope, id: await this.scopeId(meta, req, ctx) }
      : undefined;
    // A missing scope id (absent field, resolver found nothing) is '' so only unscoped grants pass.
    if (
      can(
        ctx.roles,
        this.opts.permissions,
        meta.permission,
        scope && { type: scope.type, id: scope.id ?? '' },
      )
    ) {
      return true;
    }
    return this.deny(meta, scope);
  }

  private deny(
    meta: CanMetadata | undefined,
    scope: { type: string; id: string | null } | undefined,
  ): never {
    this.logger.warn(
      `Permission denied: ${meta?.permission ?? '(none declared)'}${scope ? ` scope=${scope.type}:${scope.id ?? 'unresolved'}` : ''}`,
    );
    throw new AppError('FORBIDDEN');
  }

  private async scopeId(
    meta: CanMetadata,
    req: TenantRequest,
    ctx: RequestContext,
  ): Promise<string | null> {
    const from = meta.scope?.from ?? '';
    if (from.startsWith('resolver:')) {
      const resolver = this.opts.scopeResolvers[from.slice('resolver:'.length)];
      if (!resolver) throw new Error(`Unknown scope resolver "${from}"`);
      const id = await withRetry(() =>
        runInTenantTx(this.db, ctx, (tx) =>
          resolver({ tx, ctx, params: req.params as Record<string, string>, body: req.body }),
        ),
      );
      return isUuid(id) ? id : null;
    }
    const [source, ...path] = from.split('.');
    const root: Record<string, unknown> = { body: req.body, params: req.params, query: req.query };
    const value = path.reduce<unknown>(
      (acc, k) =>
        acc && typeof acc === 'object' ? (acc as Record<string, unknown>)[k] : undefined,
      root[source ?? ''],
    );
    return isUuid(value) ? value : null;
  }
}

/** Pure check of the raw body against @WritePolicy; 403 FIELD_NOT_WRITABLE. Opens no tx. */
@Injectable()
export class FieldWriteGuard implements CanActivate {
  constructor(
    @Inject(Reflector) private readonly reflector: Reflector,
    @Inject(TENANCY_OPTIONS) private readonly opts: TenancyModuleOptions,
  ) {}

  canActivate(context: ExecutionContext): boolean {
    const req = context.switchToHttp().getRequest<TenantRequest>();
    const schema = this.reflector.get<string | undefined>(WRITE_POLICY_KEY, context.getHandler());
    if (!schema || !req.requestContext) return true;
    const roles = req.requestContext.roles.map((g) => g.role);
    const fields = unwritableFields(req.body, schema, roles, this.opts.writePolicies);
    if (fields.length === 0) return true;
    throw new AppError('FIELD_NOT_WRITABLE', {
      errors: fields.map((path) => ({ path, message: 'Your role may not set this field' })),
    });
  }
}
