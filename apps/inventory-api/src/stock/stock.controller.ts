import { Controller } from '@nestjs/common';
import { inventoryEndpoints as ep } from '@repo/contracts';
import type {
  IssueRequest,
  IssueResult,
  LedgerEntry,
  LedgerQuery,
  ReceiptRequest,
  ReceiptResult,
} from '@repo/contracts';
import { BodyOf, Endpoint, ParamsOf, QueryOf } from '../http/endpoint.js';
import { requestScope } from '../http/actor.js';
import { StockService } from './stock.service.js';

@Controller()
export class StockController {
  constructor(private readonly stock: StockService) {}

  @Endpoint(ep.listLedger, { serialize: 'LedgerEntry' })
  ledger(
    @ParamsOf(ep.listLedger) params: { itemId: string },
    @QueryOf(ep.listLedger) q: LedgerQuery,
  ): Promise<{ items: LedgerEntry[]; nextCursor: string | null }> {
    return this.stock.ledgerPage(requestScope().tx, params.itemId, q);
  }

  @Endpoint(ep.receive, { serialize: 'ReceiptResult', writePolicy: 'ReceiptRequest' })
  receive(@BodyOf(ep.receive) body: ReceiptRequest): Promise<ReceiptResult> {
    const { tx, actor } = requestScope();
    return this.stock.receive(tx, actor, body);
  }

  @Endpoint(ep.issue, { serialize: 'IssueResult' })
  issue(@BodyOf(ep.issue) body: IssueRequest): Promise<IssueResult> {
    const { tx, actor } = requestScope();
    return this.stock.issue(tx, actor, body);
  }
}
