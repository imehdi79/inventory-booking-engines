import { Body, Controller, HttpCode, Post } from '@nestjs/common';
import { bookingEndpoints, type BookingRaceRequest, type RaceResult } from '@repo/contracts';
import { SkipIdempotency, ZodValidationPipe } from '@repo/server-kit';
import { Can, NoRequestTx, Serialize, getRequestContext } from '@repo/tenancy';
import { actorFromContext } from '../common/actor.js';
import { RaceService } from './race.service.js';

@Controller('demo')
export class DemoController {
  constructor(private readonly race: RaceService) {}

  @Post('race')
  @HttpCode(200)
  @Can('demo.race')
  @NoRequestTx()
  @SkipIdempotency()
  @Serialize(null)
  run(
    @Body(new ZodValidationPipe(bookingEndpoints.race.body!)) body: BookingRaceRequest,
  ): Promise<RaceResult> {
    return this.race.race(actorFromContext(getRequestContext()), body);
  }
}
