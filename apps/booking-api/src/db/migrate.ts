import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { applyRepeatableSql } from '@repo/server-kit';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import pg from 'pg';
import { drizzleFolder, repeatableSqlDirs } from './paths.js';

/** Drizzle migrations (tables), then the repeatable SQL (RLS, grants, triggers). Run as app_owner. */
export async function migrateDatabase(ownerUrl: string): Promise<void> {
  const pool = new pg.Pool({ connectionString: ownerUrl, max: 2 });
  try {
    await migrate(drizzle(pool), { migrationsFolder: drizzleFolder() });
    await applyRepeatableSql(pool, repeatableSqlDirs());
  } finally {
    await pool.end();
  }
}

// Run as a script (`pnpm db:migrate`), not when imported by the tests or the seed.
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const url = process.env.DATABASE_URL_OWNER;
  if (!url) throw new Error('DATABASE_URL_OWNER is required');
  await migrateDatabase(url);
  console.log('migrations applied');
}
