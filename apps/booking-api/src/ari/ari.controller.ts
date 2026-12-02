import { Body, Controller, Get, HttpCode, Post, Query } from '@nestjs/common';
import {
  bookingEndpoints,
  type AriGrid,
  type AriQuery,
  type AriUpdateRequest,
  type AriUpdateResult,
} from '@repo/contracts';
import { ZodValidationPipe } from '@repo/server-kit';
import { Can, Serialize, currentTx, getRequestContext } from '@repo/tenancy';
import { actorFromContext } from '../common/actor.js';
import { AriService } from './ari.service.js';

@Controller('ari')
export class AriController {
  constructor(private readonly ari: AriService) {}

  @Get()
  @Can('ari.read')
  @Serialize('AriGrid')
  grid(
    @Query(new ZodValidationPipe(bookingEndpoints.getAri.query!)) q: AriQuery,
  ): Promise<AriGrid> {
    return this.ari.grid(currentTx(), q);
  }

  @Post('updates')
  @HttpCode(200)
  @Can('ari.write')
  @Serialize(null)
  update(
    @Body(new ZodValidationPipe(bookingEndpoints.updateAri.body!)) body: AriUpdateRequest,
  ): Promise<AriUpdateResult> {
    return this.ari.update(currentTx(), actorFromContext(getRequestContext()), body);
  }
}
