import {
  Controller,
  Get,
  Inject,
  Module,
  ServiceUnavailableException,
  type DynamicModule,
} from '@nestjs/common';
import type { Health } from '@repo/contracts';
import type { Pool } from 'pg';
import { RW_POOL } from './db.js';
import { Public } from './http.js';

@Public()
@Controller()
class HealthController {
  constructor(@Inject(RW_POOL) private readonly pool: Pool) {}

  @Get('health')
  health(): Health {
    return { status: 'ok' };
  }

  @Get('ready')
  async ready(): Promise<Health> {
    try {
      await this.pool.query('SELECT 1');
    } catch {
      throw new ServiceUnavailableException();
    }
    return { status: 'ok', checks: { database: 'up' } };
  }
}

/** `/health` (liveness) and `/ready` (SELECT 1 on the RW pool). The app provides `RW_POOL`. */
@Module({})
export class HealthModule {
  static forRoot(): DynamicModule {
    return { module: HealthModule, controllers: [HealthController] };
  }
}
