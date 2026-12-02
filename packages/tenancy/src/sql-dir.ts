import { fileURLToPath } from 'node:url';

/** Repeatable SQL of this package; pass first to `applyRepeatableSql` (before server-kit's and the app's). */
export const TENANCY_SQL_DIR: string = fileURLToPath(new URL('../sql', import.meta.url));
