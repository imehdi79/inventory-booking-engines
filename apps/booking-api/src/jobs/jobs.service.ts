import {
  Inject,
  Injectable,
  Logger,
  type OnModuleDestroy,
  type OnModuleInit,
} from '@nestjs/common';
import { SchedulerRegistry } from '@nestjs/schedule';
import { APP_CONFIG, JOBS_DB, idempotencyStore, runJobTx, type Db } from '@repo/server-kit';
import type { BookingConfig } from '../config.js';
import { ChannelRelay } from '../channel/channel-relay.js';
import { AllotmentReleaseJob } from './allotment-release.job.js';
import { Sweeper } from './sweeper.js';

/**
 * Background intervals (`@nestjs/schedule`), all on the app_jobs pool. `JOBS_ENABLED=false` registers none;
 * tests call `runOnce()` on each job instead. A tick that is still running is skipped, not stacked.
 */
@Injectable()
export class JobsService implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger('Jobs');
  private readonly running = new Set<string>();

  constructor(
    @Inject(APP_CONFIG) private readonly cfg: BookingConfig,
    @Inject(JOBS_DB) private readonly jobsDb: Db,
    private readonly registry: SchedulerRegistry,
    private readonly sweeper: Sweeper,
    private readonly release: AllotmentReleaseJob,
    private readonly relay: ChannelRelay,
  ) {}

  onModuleInit(): void {
    if (!this.cfg.JOBS_ENABLED) return;
    this.every('sweeper', this.cfg.SWEEPER_INTERVAL_MS, () => this.sweeper.runOnce());
    this.every('allotment-release', this.cfg.ALLOTMENT_RELEASE_INTERVAL_MS, () =>
      this.release.runOnce(),
    );
    this.every('outbox-relay', this.cfg.OUTBOX_RELAY_INTERVAL_MS, () => this.relay.runOnce());
    this.every('idempotency-purge', 10 * 60_000, () =>
      runJobTx(this.jobsDb, (tx) => idempotencyStore.purgeExpired(tx)),
    );
  }

  onModuleDestroy(): void {
    for (const name of this.registry.getIntervals()) this.registry.deleteInterval(name);
  }

  private every(name: string, ms: number, job: () => Promise<unknown>): void {
    const handle = setInterval(() => {
      if (this.running.has(name)) return;
      this.running.add(name);
      job()
        .catch((err: unknown) => this.log.error(`${name} failed: ${String(err)}`))
        .finally(() => this.running.delete(name));
    }, ms);
    this.registry.addInterval(name, handle);
  }
}
