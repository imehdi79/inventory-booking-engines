import { Controller, Get, Query } from '@nestjs/common';
import { bookingEndpoints, type AvailabilityQuery, type AvailabilityResult } from '@repo/contracts';
import { ZodValidationPipe } from '@repo/server-kit';
import { Can, Serialize, currentTx, getRequestContext } from '@repo/tenancy';
import { actorFromContext } from '../common/actor.js';
import { AvailabilityService } from './availability.service.js';

@Controller('availability')
export class AvailabilityController {
  constructor(private readonly availability: AvailabilityService) {}

  @Get()
  @Can('availability.search')
  @Serialize('AvailabilityResult')
  search(
    @Query(new ZodValidationPipe(bookingEndpoints.searchAvailability.query!)) q: AvailabilityQuery,
  ): Promise<AvailabilityResult> {
    return this.availability.search(currentTx(), actorFromContext(getRequestContext()), q);
  }
}
