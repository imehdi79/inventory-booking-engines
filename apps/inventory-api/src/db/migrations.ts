import { fileURLToPath } from 'node:url';
import { SERVER_KIT_SQL_DIR, applyRepeatableSql } from '@repo/server-kit';
import { TENANCY_SQL_DIR } from '@repo/tenancy';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import pg from 'pg';

// Both src/db and dist/db sit two levels below the package root.
const MIGRATIONS = fileURLToPath(new URL('../../drizzle', import.meta.url));
const APP_SQL = fileURLToPath(new URL('../../src/db/sql', import.meta.url));

/** Drizzle migrations, then repeatable SQL: tenancy, server-kit, app (CONTRACT section 1). Run as app_owner. */
export async function migrateDatabase(ownerUrl: string): Promise<void> {
  const pool = new pg.Pool({ connectionString: ownerUrl, max: 2 });
  try {
    await migrate(drizzle(pool), { migrationsFolder: MIGRATIONS });
    await applyRepeatableSql(pool, [TENANCY_SQL_DIR, SERVER_KIT_SQL_DIR, APP_SQL]);
  } finally {
    await pool.end();
  }
}
