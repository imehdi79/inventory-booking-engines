import { fileURLToPath } from 'node:url';

/** Repeatable SQL of this package; pass to `applyRepeatableSql` after the tenancy directory. */
export const SERVER_KIT_SQL_DIR: string = fileURLToPath(new URL('../sql', import.meta.url));
