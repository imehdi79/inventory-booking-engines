import { Body, Controller, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import {
  bookingEndpoints,
  type AllotmentGrid,
  type AllotmentQuery,
  type AllotmentSetRequest,
  type Contract,
} from '@repo/contracts';
import { ZodValidationPipe } from '@repo/server-kit';
import { Can, Serialize, currentTx, getRequestContext } from '@repo/tenancy';
import { actorFromContext } from '../common/actor.js';
import { ContractsService } from './contracts.service.js';

const idPipe = new ZodValidationPipe(bookingEndpoints.getAllotments.params!);

@Controller('contracts')
export class ContractsController {
  constructor(private readonly contracts: ContractsService) {}

  @Get()
  @Can('contract.read')
  @Serialize('Contract')
  list(): Promise<Contract[]> {
    return this.contracts.list(currentTx(), actorFromContext(getRequestContext()));
  }

  @Get(':id/allotments')
  @Can('allotment.read')
  @Serialize(null)
  allotments(
    @Param(idPipe) p: { id: string },
    @Query(new ZodValidationPipe(bookingEndpoints.getAllotments.query!)) q: AllotmentQuery,
  ): Promise<AllotmentGrid> {
    return this.contracts.grid(currentTx(), p.id, q.from, q.to);
  }

  @Post(':id/allotments')
  @HttpCode(200)
  @Can('allotment.write')
  @Serialize(null)
  setAllotments(
    @Param(idPipe) p: { id: string },
    @Body(new ZodValidationPipe(bookingEndpoints.setAllotments.body!)) body: AllotmentSetRequest,
  ): Promise<AllotmentGrid> {
    return this.contracts.set(currentTx(), actorFromContext(getRequestContext()), p.id, body);
  }
}
