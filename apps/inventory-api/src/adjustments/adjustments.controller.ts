import { Controller } from '@nestjs/common';
import { inventoryEndpoints as ep } from '@repo/contracts';
import type { Adjustment, AdjustmentQuery, AdjustmentRequest } from '@repo/contracts';
import { BodyOf, Endpoint, ParamsOf, QueryOf } from '../http/endpoint.js';
import { requestScope } from '../http/actor.js';
import { AdjustmentsService } from './adjustments.service.js';

@Controller()
export class AdjustmentsController {
  constructor(private readonly adjustments: AdjustmentsService) {}

  @Endpoint(ep.listAdjustments, { serialize: 'Adjustment' })
  list(@QueryOf(ep.listAdjustments) q: AdjustmentQuery): Promise<Adjustment[]> {
    return this.adjustments.list(requestScope().tx, q);
  }

  @Endpoint(ep.requestAdjustment, { serialize: 'Adjustment' })
  request(@BodyOf(ep.requestAdjustment) body: AdjustmentRequest): Promise<Adjustment> {
    const { tx, actor } = requestScope();
    return this.adjustments.request(tx, actor, body);
  }

  @Endpoint(ep.approveAdjustment, { serialize: 'Adjustment' })
  approve(
    @ParamsOf(ep.approveAdjustment) p: { id: string },
    @BodyOf(ep.approveAdjustment) _b: object,
  ): Promise<Adjustment> {
    const { tx, actor } = requestScope();
    return this.adjustments.approve(tx, actor, p.id);
  }

  @Endpoint(ep.rejectAdjustment, { serialize: 'Adjustment' })
  reject(
    @ParamsOf(ep.rejectAdjustment) p: { id: string },
    @BodyOf(ep.rejectAdjustment) _b: object,
  ): Promise<Adjustment> {
    const { tx, actor } = requestScope();
    return this.adjustments.reject(tx, actor, p.id);
  }
}
