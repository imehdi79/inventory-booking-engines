import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import { DiscoveryService, Reflector } from '@nestjs/core';
import { IS_PUBLIC_KEY } from '@repo/server-kit';
import { SERIALIZE_KEY } from './field-policy.js';
import { TENANCY_OPTIONS, type TenancyModuleOptions } from './options.js';
import { AUTHENTICATED_KEY, CAN_KEY, type CanMetadata } from './permissions.js';
import { isPublicPath } from './request.js';

// Metadata keys of Nest itself (PATH_METADATA and METHOD_METADATA in @nestjs/common/constants).
const PATH = 'path';
const METHOD = 'method';

const first = (v: unknown): string =>
  Array.isArray(v) ? String(v[0] ?? '') : typeof v === 'string' ? v : '';
const joinPath = (...parts: string[]): string =>
  `/${parts
    .map((p) => p.replace(/^\/+|\/+$/g, ''))
    .filter(Boolean)
    .join('/')}`;

/**
 * Startup check: every non-public route declares @Can or @Authenticated, and @Serialize, so a forgotten
 * decorator can neither open a route nor leak restricted fields. Also checks that scope resolvers exist.
 */
@Injectable()
export class RouteCheck implements OnModuleInit {
  constructor(
    @Inject(DiscoveryService) private readonly discovery: DiscoveryService,
    @Inject(Reflector) private readonly reflector: Reflector,
    @Inject(TENANCY_OPTIONS) private readonly opts: TenancyModuleOptions,
  ) {}

  onModuleInit(): void {
    const problems: string[] = [];
    for (const { instance, metatype } of this.discovery.getControllers()) {
      if (!instance || typeof metatype !== 'function') continue;
      const base = first(Reflect.getMetadata(PATH, metatype));
      const proto = Object.getPrototypeOf(instance) as Record<string, unknown>;
      for (const name of Object.getOwnPropertyNames(proto)) {
        const handler = proto[name];
        if (typeof handler !== 'function' || Reflect.getMetadata(METHOD, handler) === undefined) {
          continue;
        }
        const path = joinPath(base, first(Reflect.getMetadata(PATH, handler)));
        const label = `${metatype.name}.${name} (${path})`;
        const isPublic =
          isPublicPath(path) ||
          this.reflector.getAllAndOverride<boolean | undefined>(IS_PUBLIC_KEY, [
            handler,
            metatype,
          ]) === true;
        if (isPublic) continue;

        const can = this.reflector.get<CanMetadata | undefined>(CAN_KEY, handler);
        if (!can && !this.reflector.get<boolean | undefined>(AUTHENTICATED_KEY, handler)) {
          problems.push(`${label}: missing @Can(...) or @Authenticated()`);
        }
        if (this.reflector.get<unknown>(SERIALIZE_KEY, handler) === undefined) {
          problems.push(`${label}: missing @Serialize(resource) or @Serialize(null)`);
        }
        const from = can?.scope?.from;
        if (
          from?.startsWith('resolver:') &&
          !this.opts.scopeResolvers[from.slice('resolver:'.length)]
        ) {
          problems.push(`${label}: unknown scope resolver "${from}"`);
        }
      }
    }
    if (problems.length > 0) {
      throw new Error(`TenancyModule refuses to start:\n  ${problems.join('\n  ')}`);
    }
  }
}
