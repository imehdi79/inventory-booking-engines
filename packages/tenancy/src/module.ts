import {
  Injectable,
  Module,
  RequestMethod,
  type DynamicModule,
  type MiddlewareConsumer,
  type NestMiddleware,
  type NestModule,
} from '@nestjs/common';
import { APP_FILTER, APP_GUARD, APP_INTERCEPTOR, DiscoveryModule } from '@nestjs/core';
import { ProblemFilter, resolveRequestId, setLogContextProvider } from '@repo/server-kit';
import type { NextFunction, Request, Response } from 'express';
import { AuthController, MeController } from './auth.controller.js';
import { PgUserDirectory, USER_DIRECTORY } from './auth.js';
import { currentLogContext, runWithRequestId } from './context.js';
import { AuthGuard, FieldWriteGuard, PermissionGuard } from './guards.js';
import { FieldVisibilityInterceptor, TenantRequestInterceptor } from './interceptors.js';
import { TENANCY_OPTIONS, type TenancyModuleOptions } from './options.js';
import { RouteCheck } from './route-check.js';

export { TENANCY_OPTIONS, type TenancyModuleOptions } from './options.js';
export { AuthGuard, FieldWriteGuard, PermissionGuard } from './guards.js';
export { FieldVisibilityInterceptor, TenantRequestInterceptor } from './interceptors.js';

/** x-request-id (or a new UUID), echoed in the response and bound for the whole request. */
@Injectable()
export class RequestIdMiddleware implements NestMiddleware {
  use(req: Request, res: Response, next: NextFunction): void {
    const id = resolveRequestId(req, res);
    runWithRequestId(id, next);
  }
}

/**
 * `forRoot` registers AuthController (/auth/*), MeController (/me), ProblemFilter, the global guards in the
 * order AuthGuard, PermissionGuard, FieldWriteGuard and the global interceptors TenantRequestInterceptor,
 * FieldVisibilityInterceptor (CONTRACT sections 3 and 9.3). The app provides `RW_DB` and `APP_CONFIG` globally.
 */
@Module({})
export class TenancyModule implements NestModule {
  static forRoot(opts: TenancyModuleOptions): DynamicModule {
    setLogContextProvider(currentLogContext);
    return {
      module: TenancyModule,
      global: true,
      imports: [DiscoveryModule],
      controllers: [AuthController, MeController],
      providers: [
        { provide: TENANCY_OPTIONS, useValue: opts },
        { provide: USER_DIRECTORY, useClass: opts.userDirectory ?? PgUserDirectory },
        { provide: APP_FILTER, useClass: ProblemFilter },
        { provide: APP_GUARD, useClass: AuthGuard },
        { provide: APP_GUARD, useClass: PermissionGuard },
        { provide: APP_GUARD, useClass: FieldWriteGuard },
        { provide: APP_INTERCEPTOR, useClass: TenantRequestInterceptor },
        { provide: APP_INTERCEPTOR, useClass: FieldVisibilityInterceptor },
        RouteCheck,
      ],
      exports: [TENANCY_OPTIONS, USER_DIRECTORY],
    };
  }

  configure(consumer: MiddlewareConsumer): void {
    consumer.apply(RequestIdMiddleware).forRoutes({ path: '{*splat}', method: RequestMethod.ALL });
  }
}
