import {
  Module,
  type CallHandler,
  type CanActivate,
  type DynamicModule,
  type ExecutionContext,
  type NestInterceptor,
  type Type,
} from '@nestjs/common';
import type { Observable } from 'rxjs';
import type { UserDirectory } from './auth.js';
import type { FieldPolicyRegistry, WritePolicyRegistry } from './field-policy.js';
import type { RolePermissionRegistry, ScopeResolver } from './permissions.js';

export interface TenancyModuleOptions {
  appName: string;
  roles: readonly string[];
  permissions: RolePermissionRegistry;
  fieldPolicies: FieldPolicyRegistry;
  writePolicies: WritePolicyRegistry;
  scopeResolvers: Readonly<Record<string, ScopeResolver>>;
  /** Default: PgUserDirectory. */
  userDirectory?: Type<UserDirectory>;
}

/** DI token for the options passed to `TenancyModule.forRoot`. */
export const TENANCY_OPTIONS: unique symbol = Symbol('TENANCY_OPTIONS');

/** Verifies the JWT, builds the RequestContext. Skips @Public() routes and /health, /ready, /docs, /auth/, /mock-channel/. */
export class AuthGuard implements CanActivate {
  canActivate(_context: ExecutionContext): boolean | Promise<boolean> {
    throw new Error('not implemented');
  }
}

/** Reads @Can / @Authenticated; refuses to start when a non-public route has neither. */
export class PermissionGuard implements CanActivate {
  canActivate(_context: ExecutionContext): boolean | Promise<boolean> {
    throw new Error('not implemented');
  }
}

/** Pure check of the raw body against @WritePolicy; 403 FIELD_NOT_WRITABLE. Opens no tx. */
export class FieldWriteGuard implements CanActivate {
  canActivate(_context: ExecutionContext): boolean | Promise<boolean> {
    throw new Error('not implemented');
  }
}

/** One transaction per request, with idempotency for POST (CONTRACT section 3). Outermost interceptor. */
export class TenantRequestInterceptor implements NestInterceptor {
  intercept(_context: ExecutionContext, _next: CallHandler): Observable<unknown> {
    throw new Error('not implemented');
  }
}

/** Serializes the handler result with @Serialize and the field policies, inside the request tx. */
export class FieldVisibilityInterceptor implements NestInterceptor {
  intercept(_context: ExecutionContext, _next: CallHandler): Observable<unknown> {
    throw new Error('not implemented');
  }
}

/**
 * `forRoot` registers AuthController (/auth/*), MeController (/me), the global guards in the order
 * AuthGuard, PermissionGuard, FieldWriteGuard and the global interceptors TenantRequestInterceptor,
 * FieldVisibilityInterceptor (CONTRACT sections 3 and 9.3). The 2a stub only provides the options.
 */
@Module({})
export class TenancyModule {
  static forRoot(opts: TenancyModuleOptions): DynamicModule {
    return {
      module: TenancyModule,
      global: true,
      providers: [{ provide: TENANCY_OPTIONS, useValue: opts }],
      exports: [TENANCY_OPTIONS],
    };
  }
}
