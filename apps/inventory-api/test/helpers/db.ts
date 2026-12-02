import { randomUUID } from 'node:crypto';
import { createPool, type Db } from '@repo/server-kit';
import { drizzle } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import { inject } from 'vitest';

const PASSWORDS = { app_owner: 'owner-pw', app_rw: 'rw-pw', app_jobs: 'jobs-pw' } as const;

export interface TestDb {
  name: string;
  url: (role: keyof typeof PASSWORDS) => string;
  owner: pg.Pool;
  rw: pg.Pool;
  rwDb: Db;
  ownerDb: Db;
  close(): Promise<void>;
}

/** A fresh, migrated database cloned from the template (roles and RLS as in production). */
export async function createTestDb(): Promise<TestDb> {
  const host = inject('pgHost');
  const port = inject('pgPort');
  const name = `t_${randomUUID().replaceAll('-', '').slice(0, 16)}`;
  const url = (role: keyof typeof PASSWORDS, db = name) =>
    `postgres://${role}:${PASSWORDS[role]}@${host}:${port}/${db}`;

  // CREATE DATABASE needs a role with CREATEDB; the template owner is a plain role, so use the superuser path.
  const admin = new pg.Client({
    connectionString: `postgres://postgres:postgres@${host}:${port}/postgres`,
  });
  await admin.connect();
  await admin.query(`CREATE DATABASE ${name} TEMPLATE inv_template OWNER app_owner`);
  await admin.end();

  const owner = createPool(url('app_owner'), { max: 4 });
  const rw = createPool(url('app_rw'), { max: 20 });
  return {
    name,
    url: (role) => url(role),
    owner,
    rw,
    rwDb: drizzle(rw),
    ownerDb: drizzle(owner),
    async close() {
      await Promise.all([owner.end(), rw.end()]);
    },
  };
}
