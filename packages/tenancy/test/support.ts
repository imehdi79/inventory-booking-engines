import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { SERVER_KIT_SQL_DIR, applyRepeatableSql, createPool } from '@repo/server-kit';
import { drizzle } from 'drizzle-orm/node-postgres';
import type { Pool } from 'pg';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { TENANCY_SQL_DIR } from '../src/sql-dir.js';
import type { Db } from '../src/types.js';

export const ORG_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
export const ORG_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
export const USER_CLERK = '00000000-0000-4000-8000-000000000001';
export const USER_ADMIN = '00000000-0000-4000-8000-000000000002';
export const USER_B = '00000000-0000-4000-8000-000000000003';
export const WH_1 = '11111111-1111-4111-8111-111111111111';
export const WH_2 = '22222222-2222-4222-8222-222222222222';

const DDL = `
CREATE TABLE organizations (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), name text NOT NULL, kind text NOT NULL, created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE users (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), org_id uuid NOT NULL REFERENCES organizations(id), email text NOT NULL, name text NOT NULL, password_hash text NOT NULL, demo_can text, demo_cannot text, created_at timestamptz NOT NULL DEFAULT now());
CREATE UNIQUE INDEX users_email_lower_idx ON users (lower(email));
CREATE TABLE role_assignments (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), org_id uuid NOT NULL REFERENCES organizations(id), user_id uuid NOT NULL REFERENCES users(id), role text NOT NULL, scope_type text, scope_id uuid, created_at timestamptz NOT NULL DEFAULT now(), CHECK ((scope_type IS NULL) = (scope_id IS NULL)));
CREATE TABLE idempotency_keys (org_id uuid NOT NULL, key text NOT NULL, user_id uuid NOT NULL, request_hash text NOT NULL, status text NOT NULL CHECK (status IN ('in_progress','completed')), lock_token uuid NOT NULL, locked_until timestamptz NOT NULL, response_status int, response_body jsonb, created_at timestamptz NOT NULL DEFAULT now(), expires_at timestamptz NOT NULL, PRIMARY KEY (org_id, key));
CREATE TABLE outbox_events (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), seq bigint GENERATED ALWAYS AS IDENTITY, org_id uuid NOT NULL, type text NOT NULL, aggregate_type text NOT NULL, aggregate_id uuid NOT NULL, payload jsonb NOT NULL, status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','delivered','dead')), attempts int NOT NULL DEFAULT 0, next_attempt_at timestamptz NOT NULL DEFAULT now(), last_error text, created_at timestamptz NOT NULL DEFAULT now(), delivered_at timestamptz);
CREATE TABLE outbox_deliveries (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), seq bigint GENERATED ALWAYS AS IDENTITY, org_id uuid NOT NULL, event_id uuid NOT NULL REFERENCES outbox_events(id), attempt int NOT NULL, attempted_at timestamptz NOT NULL, http_status int, error text, duration_ms int NOT NULL);
CREATE TABLE gadgets (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), org_id uuid NOT NULL, name text NOT NULL, cost int NOT NULL DEFAULT 0);
CREATE TABLE notes (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), org_id uuid NOT NULL, body text NOT NULL);
`;

const APP_SQL = `
ALTER TABLE gadgets ENABLE ROW LEVEL SECURITY; ALTER TABLE gadgets FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON gadgets;
CREATE POLICY tenant_isolation ON gadgets FOR ALL USING (org_id = app_current_org()) WITH CHECK (org_id = app_current_org());
ALTER TABLE notes ENABLE ROW LEVEL SECURITY; ALTER TABLE notes FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON notes;
CREATE POLICY tenant_isolation ON notes FOR ALL USING (org_id = app_current_org()) WITH CHECK (org_id = app_current_org());
GRANT SELECT, INSERT, UPDATE, DELETE ON gadgets, notes TO app_rw;
`;

export interface TestDb {
  container: StartedPostgreSqlContainer;
  owner: Pool;
  rw: Pool;
  jobs: Pool;
  rwDb: Db;
  jobsDb: Db;
  stop(): Promise<void>;
}

/** Postgres 17 with the three roles as infra/postgres/init creates them, the shared tables, and the repeatable SQL. */
export async function startDb(): Promise<TestDb> {
  const container = await new PostgreSqlContainer('postgres:17-alpine').start();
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
  await owner.query(`REVOKE ALL ON DATABASE app FROM PUBLIC; GRANT CONNECT ON DATABASE app TO app_rw, app_jobs;
    REVOKE CREATE ON SCHEMA public FROM PUBLIC; GRANT USAGE ON SCHEMA public TO app_rw, app_jobs;`);
  await owner.query(DDL);
  const appDir = mkdtempSync(join(tmpdir(), 'tenancy-test-sql-'));
  writeFileSync(join(appDir, '001-app.sql'), APP_SQL);
  await applyRepeatableSql(owner, [TENANCY_SQL_DIR, SERVER_KIT_SQL_DIR, appDir]);
  const rw = createPool(url('app_rw', 'rw'), { max: 10 });
  const jobs = createPool(url('app_jobs', 'j'), { max: 5 });
  return {
    container,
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
