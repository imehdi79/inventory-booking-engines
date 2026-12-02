import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { signToken, type RoleGrant } from '@repo/tenancy';
import request from 'supertest';
import { AppModule } from '../../src/app.module.js';
import type { AppConfig } from '../../src/config.js';
import type { TestDb } from './db.js';

export const JWT_SECRET = 'test-secret-test-secret-test-secret-123';

export interface TestApp {
  app: INestApplication;
  http: () => ReturnType<typeof request>;
  /** A bearer token for a (not necessarily stored) user with these grants. */
  token(userId: string, orgId: string, roles: RoleGrant[], name?: string): Promise<string>;
  close(): Promise<void>;
}

export async function createApp(db: TestDb, demo = true): Promise<TestApp> {
  const config: AppConfig = {
    NODE_ENV: 'test',
    PORT: 0,
    DATABASE_URL: db.url('app_rw'),
    DATABASE_URL_JOBS: db.url('app_jobs'),
    DATABASE_URL_OWNER: db.url('app_owner'),
    JWT_SECRET,
    JWT_ISSUER: 'inventory-api',
    DEMO_MODE: demo,
    CORS_ORIGINS: [],
    LOG_LEVEL: 'silent',
  };
  const moduleRef = await Test.createTestingModule({
    imports: [AppModule.register(config)],
  }).compile();
  const app = moduleRef.createNestApplication({ logger: false });
  await app.init();
  return {
    app,
    http: () => request(app.getHttpServer() as Parameters<typeof request>[0]),
    token: async (userId, orgId, roles, name = 'Test User') =>
      (
        await signToken(
          {
            id: userId,
            orgId,
            orgKind: 'company',
            orgName: 'Test Co',
            email: `${userId}@x.example`,
            name,
            passwordHash: '',
          },
          roles,
          { secret: JWT_SECRET, issuer: 'inventory-api' },
        )
      ).token,
    close: () => app.close(),
  };
}
