import {
  Global,
  Inject,
  Module,
  type DynamicModule,
  type OnApplicationShutdown,
} from '@nestjs/common';
import { APP_CONFIG, createPool, JOBS_DB, JOBS_POOL, RW_DB, RW_POOL } from '@repo/server-kit';
import { drizzle } from 'drizzle-orm/node-postgres';
import type { Pool } from 'pg';
import type { AppConfig } from '../config.js';

/** Provides the config and the two pools (app_rw for requests, app_jobs for background jobs). */
@Global()
@Module({})
export class DatabaseModule implements OnApplicationShutdown {
  constructor(
    @Inject(RW_POOL) private readonly rw: Pool,
    @Inject(JOBS_POOL) private readonly jobs: Pool,
  ) {}

  static forRoot(config: AppConfig): DynamicModule {
    const providers = [
      { provide: APP_CONFIG, useValue: config },
      {
        provide: RW_POOL,
        useFactory: () => createPool(config.DATABASE_URL, { applicationName: 'inventory-api' }),
      },
      {
        provide: JOBS_POOL,
        useFactory: () =>
          createPool(config.DATABASE_URL_JOBS, { max: 3, applicationName: 'inventory-jobs' }),
      },
      { provide: RW_DB, useFactory: (pool: Pool) => drizzle(pool), inject: [RW_POOL] },
      { provide: JOBS_DB, useFactory: (pool: Pool) => drizzle(pool), inject: [JOBS_POOL] },
    ];
    return { module: DatabaseModule, providers, exports: providers.map((p) => p.provide) };
  }

  async onApplicationShutdown(): Promise<void> {
    await Promise.all([this.rw.end(), this.jobs.end()]);
  }
}
