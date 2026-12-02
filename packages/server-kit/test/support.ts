import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { drizzle } from 'drizzle-orm/node-postgres';
import type { Pool } from 'pg';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SERVER_KIT_SQL_DIR, applyRepeatableSql, createPool, type Db } from '../src/index.js';

const DDL = `
CREATE TABLE idempotency_keys (org_id uuid NOT NULL, key text NOT NULL, user_id uuid NOT NULL, request_hash text NOT NULL, status text NOT NULL CHECK (status IN ('in_progress','completed')), lock_token uuid NOT NULL, locked_until timestamptz NOT NULL, response_status int, response_body jsonb, created_at timestamptz NOT NULL DEFAULT now(), expires_at timestamptz NOT NULL, PRIMARY KEY (org_id, key));
CREATE TABLE outbox_events (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), seq bigint GENERATED ALWAYS AS IDENTITY, org_id uuid NOT NULL, type text NOT NULL, aggregate_type text NOT NULL, aggregate_id uuid NOT NULL, payload jsonb NOT NULL, status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','delivered','dead')), attempts int NOT NULL DEFAULT 0, next_attempt_at timestamptz NOT NULL DEFAULT now(), last_error text, created_at timestamptz NOT NULL DEFAULT now(), delivered_at timestamptz);
CREATE TABLE outbox_deliveries (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), seq bigint GENERATED ALWAYS AS IDENTITY, org_id uuid NOT NULL, event_id uuid NOT NULL REFERENCES outbox_events(id), attempt int NOT NULL, attempted_at timestamptz NOT NULL, http_status int, error text, duration_ms int NOT NULL);
`;

export interface TestDb {
  owner: Pool;
  rw: Pool;
  jobs: Pool;
  rwDb: Db;
  jobsDb: Db;
  stop(): Promise<void>;
}

/** Postgres 17 with the three roles as infra/postgres/init creates them, the server-kit tables and its SQL. */
export async function startDb(): Promise<TestDb> {
  const container: StartedPostgreSqlContainer = await new PostgreSqlContainer(
    'postgres:17-alpine',
  ).start();
  const admin = createPool(container.getConnectionUri());
  for (const stmt of [
    "CREATE ROLE app_owner LOGIN BYPASSRLS PASSWORD 'o'",
    "CREATE ROLE app_rw LOGIN NOSUPERUSER NOBYPASSRLS NOINHERIT PASSWORD 'rw'",
    "CREATE ROLE app_jobs LOGIN BYPASSRLS PASSWORD 'j'",
    'CREATE DATABASE app OWNER app_owner',
  ]) {
    await admin.query(stmt);
  }
  await admin.end();
  const url = (u: string, p: string) =>
    `postgres://${u}:${p}@${container.getHost()}:${container.getMappedPort(5432)}/app`;
  const owner = createPool(url('app_owner', 'o'), { max: 2 });
  await owner.query('REVOKE ALL ON DATABASE app FROM PUBLIC');
  await owner.query('GRANT CONNECT ON DATABASE app TO app_rw, app_jobs');
  await owner.query('REVOKE CREATE ON SCHEMA public FROM PUBLIC');
  await owner.query('GRANT USAGE ON SCHEMA public TO app_rw, app_jobs');
  await owner.query(DDL);
  // app_current_org() lives in the tenancy package SQL; borrow just that file.
  const helpers = join(import.meta.dirname, '../../tenancy/sql/001-helpers.sql');
  const dir = mkdtempSync(join(tmpdir(), 'sk-test-sql-'));
  writeFileSync(join(dir, '001-helpers.sql'), readFileSync(helpers, 'utf8'));
  await applyRepeatableSql(owner, [dir, SERVER_KIT_SQL_DIR]);
  const rw = createPool(url('app_rw', 'rw'), { max: 10 });
  const jobs = createPool(url('app_jobs', 'j'), { max: 10 });
  return {
    owner,
    rw,
    jobs,
    rwDb: drizzle(rw),
    jobsDb: drizzle(jobs),
    stop: async () => {
      await Promise.all([owner.end(), rw.end(), jobs.end()]);
      await container.stop();
    },
  };
}

export const ORG_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
export const ORG_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
