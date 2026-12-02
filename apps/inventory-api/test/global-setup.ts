import { PostgreSqlContainer } from '@testcontainers/postgresql';
import pg from 'pg';
import type { TestProject } from 'vitest/node';
import { migrateDatabase } from '../src/db/migrations.js';

declare module 'vitest' {
  export interface ProvidedContext {
    pgHost: string;
    pgPort: number;
  }
}

const PASSWORDS = { app_owner: 'owner-pw', app_rw: 'rw-pw', app_jobs: 'jobs-pw' } as const;

/**
 * One Postgres 17 container for the whole run, with the three roles of infra/postgres/init, and a migrated
 * template database. Each test file clones it (`createTestDb`), so files are isolated and fast.
 */
export default async function setup(project: TestProject): Promise<() => Promise<void>> {
  const container = await new PostgreSqlContainer('postgres:17-alpine')
    .withUsername('postgres')
    .withPassword('postgres')
    .start();
  const host = container.getHost();
  const port = container.getPort();
  const admin = new pg.Client({ connectionString: container.getConnectionUri() });
  await admin.connect();
  for (const stmt of [
    `CREATE ROLE app_owner LOGIN BYPASSRLS PASSWORD '${PASSWORDS.app_owner}'`,
    `CREATE ROLE app_rw LOGIN NOSUPERUSER NOBYPASSRLS NOINHERIT PASSWORD '${PASSWORDS.app_rw}'`,
    `CREATE ROLE app_jobs LOGIN BYPASSRLS PASSWORD '${PASSWORDS.app_jobs}'`,
    'CREATE DATABASE inv_template OWNER app_owner',
  ])
    await admin.query(stmt);
  await admin.end();

  const tpl = new pg.Client({
    connectionString: container.getConnectionUri().replace(/\/[^/]*$/, '/inv_template'),
  });
  await tpl.connect();
  await tpl.query(`
    REVOKE CREATE ON SCHEMA public FROM PUBLIC;
    GRANT USAGE ON SCHEMA public TO app_rw, app_jobs;`);
  await tpl.end();

  await migrateDatabase(`postgres://app_owner:${PASSWORDS.app_owner}@${host}:${port}/inv_template`);
  project.provide('pgHost', host);
  project.provide('pgPort', port);
  return async () => {
    await container.stop();
  };
}
