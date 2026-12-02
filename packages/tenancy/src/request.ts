import type { Request } from 'express';
import type { RequestContext } from './context.js';

/** Express request with what the guards attach. */
export type TenantRequest = Request & { requestContext?: RequestContext; id?: string };

/** Paths AuthGuard skips (CONTRACT section 3). Prefixes ending in `/` match children only. */
export const PUBLIC_PATH_PREFIXES = [
  '/health',
  '/ready',
  '/docs',
  '/auth/',
  '/mock-channel/',
] as const;

export function isPublicPath(path: string): boolean {
  return PUBLIC_PATH_PREFIXES.some((p) =>
    p.endsWith('/') ? path.startsWith(p) : path === p || path.startsWith(`${p}/`),
  );
}

/** Auth config the app provides under `APP_CONFIG` (a superset of this is fine). */
export interface TenancyConfig {
  JWT_SECRET: string;
  JWT_ISSUER: string;
  DEMO_MODE: boolean;
}
