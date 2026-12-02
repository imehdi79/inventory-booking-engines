import { fileURLToPath } from 'node:url';
import { PostgreSqlContainer } from '@testcontainers/postgresql';
import type { TestProject } from 'vitest/node';

declare module 'vitest' {
  export interface ProvidedContext {
    pgHost: string;
    pgPort: number;
  }
}

export const PASSWORDS = {
  postgres: 'test-postgres',
  app_owner: 'test-owner',
  app_rw: 'test-rw',
  app_jobs: 'test-jobs',
} as const;

const INIT_SCRIPT = fileURLToPath(
  new URL('../../../infra/postgres/init/01-roles-and-databases.sh', import.meta.url),
);

/** One Postgres 17 container for the whole run, created with the real init script (the three roles). */
export default async function setup(project: TestProject): Promise<() => Promise<void>> {
  const container = await new PostgreSqlContainer('postgres:17-alpine')
    .withUsername('postgres')
    .withPassword(PASSWORDS.postgres)
    .withEnvironment({
      APP_OWNER_PASSWORD: PASSWORDS.app_owner,
      APP_RW_PASSWORD: PASSWORDS.app_rw,
      APP_JOBS_PASSWORD: PASSWORDS.app_jobs,
    })
    .withCopyFilesToContainer([
      {
        source: INIT_SCRIPT,
        target: '/docker-entrypoint-initdb.d/01-roles-and-databases.sh',
        mode: 0o755,
      },
    ])
    .start();
  project.provide('pgHost', container.getHost());
  project.provide('pgPort', container.getPort());
  return async () => {
    await container.stop();
  };
}
