import { randomBytes } from 'node:crypto';
import { inject } from 'vitest';
import pg from 'pg';
import { migrateDatabase } from '../../src/db/migrate.js';
import { PASSWORDS } from '../global-setup.js';

export interface TestDb {
  ownerUrl: string;
  rwUrl: string;
  jobsUrl: string;
  drop(): Promise<void>;
}

const url = (user: keyof typeof PASSWORDS, db: string): string =>
  `postgres://${user}:${PASSWORDS[user]}@${inject('pgHost')}:${inject('pgPort')}/${db}`;

/** A fresh database in the shared container, migrated exactly like production (Drizzle, then repeatable SQL). */
export async function createTestDb(): Promise<TestDb> {
  const name = `t_${randomBytes(5).toString('hex')}`;
  const admin = new pg.Client({ connectionString: url('postgres', 'postgres') });
  await admin.connect();
  await admin.query(`CREATE DATABASE ${name} OWNER app_owner`);
  await admin.end();
  const setup = new pg.Client({ connectionString: url('postgres', name) });
  await setup.connect();
  await setup.query(`
    REVOKE ALL ON DATABASE ${name} FROM PUBLIC;
    GRANT CONNECT ON DATABASE ${name} TO app_owner, app_rw, app_jobs;
    REVOKE CREATE ON SCHEMA public FROM PUBLIC;
    GRANT USAGE ON SCHEMA public TO app_rw, app_jobs;`);
  await setup.end();
  await migrateDatabase(url('app_owner', name));
  return {
    ownerUrl: url('app_owner', name),
    rwUrl: url('app_rw', name),
    jobsUrl: url('app_jobs', name),
    async drop() {
      const c = new pg.Client({ connectionString: url('postgres', 'postgres') });
      await c.connect();
      await c.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
      await c.end();
    },
  };
}
