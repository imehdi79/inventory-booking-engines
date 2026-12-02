import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);

/** `<package>/dist/index.js` -> `<package>/sql`. The workspace packages ship their SQL next to dist. */
const packageSql = (name: string): string => join(dirname(require.resolve(name)), '..', 'sql');

/** Directories of repeatable SQL in application order (CONTRACT section 1): tenancy, server-kit, this app. */
export function repeatableSqlDirs(): string[] {
  return [
    packageSql('@repo/tenancy'),
    packageSql('@repo/server-kit'),
    fileURLToPath(new URL('./sql', import.meta.url)),
  ];
}

export const drizzleFolder = (): string => fileURLToPath(new URL('../../drizzle', import.meta.url));
