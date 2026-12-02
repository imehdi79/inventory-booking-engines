import { Controller } from '@nestjs/common';
import { inventoryEndpoints as ep } from '@repo/contracts';
import type { InventoryRaceRequest, RaceResult } from '@repo/contracts';
import { SkipIdempotency } from '@repo/server-kit';
import { NoRequestTx } from '@repo/tenancy';
import { BodyOf, Endpoint } from '../http/endpoint.js';
import { RaceService } from './race.service.js';

@Controller()
export class DemoController {
  constructor(private readonly race: RaceService) {}

  /** Owns its transactions (no request tx, no idempotency key): it is meant to be re-run. */
  @Endpoint(ep.race, { serialize: null })
  @NoRequestTx()
  @SkipIdempotency()
  runRace(@BodyOf(ep.race) body: InventoryRaceRequest): Promise<RaceResult> {
    return this.race.run(body);
  }
}
