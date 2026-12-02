import type { NodePgDatabase } from 'drizzle-orm/node-postgres';

export type { OrgKind, RoleGrant } from '@repo/contracts';

// Same definitions as `Db` and `Tx` in @repo/server-kit (types are structural, so they are interchangeable).
// Duplicated because this package can't import @repo/server-kit until `pnpm install` links the workspace
// dependency; replace with `import type { Db, Tx } from '@repo/server-kit'` then.
export type Db = NodePgDatabase;
export type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];
