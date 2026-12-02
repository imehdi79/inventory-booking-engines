import { Controller } from '@nestjs/common';
import { inventoryEndpoints as ep } from '@repo/contracts';
import type { Transfer, TransferDetail, TransferQuery, TransferRequest } from '@repo/contracts';
import { BodyOf, Endpoint, ParamsOf, QueryOf } from '../http/endpoint.js';
import { requestScope } from '../http/actor.js';
import { TransfersService } from './transfers.service.js';

@Controller()
export class TransfersController {
  constructor(private readonly transfers: TransfersService) {}

  @Endpoint(ep.listTransfers, { serialize: 'Transfer' })
  list(@QueryOf(ep.listTransfers) q: TransferQuery): Promise<Transfer[]> {
    return this.transfers.list(requestScope().tx, q);
  }

  @Endpoint(ep.shipTransfer, { serialize: 'TransferDetail' })
  ship(@BodyOf(ep.shipTransfer) body: TransferRequest): Promise<TransferDetail> {
    const { tx, actor } = requestScope();
    return this.transfers.ship(tx, actor, body);
  }

  @Endpoint(ep.receiveTransfer, { serialize: 'TransferDetail' })
  receive(
    @ParamsOf(ep.receiveTransfer) p: { id: string },
    @BodyOf(ep.receiveTransfer) _b: object,
  ): Promise<TransferDetail> {
    const { tx, actor } = requestScope();
    return this.transfers.receive(tx, actor, p.id);
  }

  @Endpoint(ep.cancelTransfer, { serialize: 'TransferDetail' })
  cancel(
    @ParamsOf(ep.cancelTransfer) p: { id: string },
    @BodyOf(ep.cancelTransfer) _b: object,
  ): Promise<TransferDetail> {
    const { tx, actor } = requestScope();
    return this.transfers.cancel(tx, actor, p.id);
  }
}
