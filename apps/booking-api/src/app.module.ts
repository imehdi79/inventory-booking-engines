import {
  Global,
  Inject,
  Module,
  type DynamicModule,
  type OnApplicationShutdown,
} from '@nestjs/common';
import { ScheduleModule } from '@nestjs/schedule';
import {
  BOOKING_FIELD_POLICIES,
  BOOKING_ROLE_PERMISSIONS,
  BOOKING_ROLES,
  BOOKING_WRITE_POLICIES,
} from '@repo/contracts';
import {
  APP_CONFIG,
  HealthModule,
  JOBS_DB,
  JOBS_POOL,
  LoggingModule,
  RW_DB,
  RW_POOL,
  createPool,
} from '@repo/server-kit';
import { TenancyModule } from '@repo/tenancy';
import { drizzle } from 'drizzle-orm/node-postgres';
import type { Pool } from 'pg';
import { AriController } from './ari/ari.controller.js';
import { AriService } from './ari/ari.service.js';
import { AvailabilityController } from './availability/availability.controller.js';
import { AvailabilityService } from './availability/availability.service.js';
import { BookingQueries } from './bookings/booking.queries.js';
import { BookingService } from './bookings/booking.service.js';
import { BookingsController } from './bookings/bookings.controller.js';
import { ChannelController, RANDOM } from './channel/channel.controller.js';
import { ChannelRelay } from './channel/channel-relay.js';
import { CLOCK, systemClock, type Clock } from './common/actor.js';
import type { BookingConfig } from './config.js';
import { ContractsController } from './contracts/contracts.controller.js';
import { ContractsService } from './contracts/contracts.service.js';
import { DemoController } from './demo/demo.controller.js';
import { RaceService } from './demo/race.service.js';
import { AllotmentReleaseJob } from './jobs/allotment-release.job.js';
import { JobsService } from './jobs/jobs.service.js';
import { Sweeper } from './jobs/sweeper.js';
import { PaymentProvider, PSP_POOL } from './payments/payment-provider.js';
import { PropertiesController } from './properties/properties.controller.js';

export interface AppOverrides {
  clock?: Clock;
  random?: () => number;
}

const POOLS = Symbol('POOLS');

/** Ends every pool the app opened. */
class PoolCloser implements OnApplicationShutdown {
  constructor(@Inject(POOLS) private readonly pools: Pool[]) {}
  async onApplicationShutdown(): Promise<void> {
    await Promise.all(this.pools.map((p) => p.end()));
  }
}

@Global()
@Module({})
class DatabaseModule {
  static register(cfg: BookingConfig, o: AppOverrides): DynamicModule {
    const rw = createPool(cfg.DATABASE_URL, { max: 10, applicationName: 'booking-api' });
    const jobs = createPool(cfg.DATABASE_URL_JOBS, { max: 5, applicationName: 'booking-jobs' });
    const psp = createPool(cfg.DATABASE_URL, { max: 5, applicationName: 'booking-psp' });
    const providers = [
      { provide: APP_CONFIG, useValue: cfg },
      { provide: RW_POOL, useValue: rw },
      { provide: RW_DB, useValue: drizzle(rw) },
      { provide: JOBS_POOL, useValue: jobs },
      { provide: JOBS_DB, useValue: drizzle(jobs) },
      { provide: PSP_POOL, useValue: psp },
      { provide: CLOCK, useValue: o.clock ?? systemClock },
      { provide: RANDOM, useValue: o.random ?? Math.random },
      { provide: POOLS, useValue: [rw, jobs, psp] },
      PoolCloser,
    ];
    return {
      module: DatabaseModule,
      providers,
      exports: providers
        .filter((p) => 'provide' in p)
        .map((p) => (p as { provide: symbol }).provide),
    };
  }
}

@Module({
  controllers: [
    PropertiesController,
    AriController,
    ContractsController,
    AvailabilityController,
    BookingsController,
    ChannelController,
    DemoController,
  ],
  providers: [
    AriService,
    ContractsService,
    AvailabilityService,
    BookingQueries,
    {
      provide: PaymentProvider,
      useFactory: (pool: Pool, cfg: BookingConfig) =>
        new PaymentProvider(pool, cfg.PAYMENT_TIMEOUT_MS),
      inject: [PSP_POOL, APP_CONFIG],
    },
    {
      provide: BookingService,
      useFactory: (clock: Clock, psp: PaymentProvider, cfg: BookingConfig) =>
        new BookingService(clock, psp, cfg.HOLD_TTL_SECONDS),
      inject: [CLOCK, PaymentProvider, APP_CONFIG],
    },
    RaceService,
    Sweeper,
    AllotmentReleaseJob,
    {
      provide: ChannelRelay,
      useFactory: (db: ConstructorParameters<typeof ChannelRelay>[0], cfg: BookingConfig) =>
        new ChannelRelay(db, {
          url: cfg.CHANNEL_WEBHOOK_URL,
          secret: cfg.CHANNEL_WEBHOOK_SECRET,
          batchSize: cfg.OUTBOX_BATCH_SIZE,
          maxAttempts: cfg.OUTBOX_MAX_ATTEMPTS,
        }),
      inject: [JOBS_DB, APP_CONFIG],
    },
    JobsService,
  ],
})
class BookingModule {}

@Module({})
export class AppModule {
  /** Builds the app from validated config; tests pass a clock and a random source. */
  static register(cfg: BookingConfig, overrides: AppOverrides = {}): DynamicModule {
    return {
      module: AppModule,
      imports: [
        DatabaseModule.register(cfg, overrides),
        LoggingModule.forRoot(cfg.LOG_LEVEL),
        ScheduleModule.forRoot(),
        HealthModule.forRoot(),
        TenancyModule.forRoot({
          appName: 'booking-api',
          roles: BOOKING_ROLES,
          permissions: BOOKING_ROLE_PERMISSIONS,
          fieldPolicies: BOOKING_FIELD_POLICIES,
          writePolicies: BOOKING_WRITE_POLICIES,
          scopeResolvers: {},
        }),
        BookingModule,
      ],
    };
  }
}
