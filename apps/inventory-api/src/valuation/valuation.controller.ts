import { Controller } from '@nestjs/common';
import { inventoryEndpoints as ep } from '@repo/contracts';
import type { IntegrityReport, Valuation } from '@repo/contracts';
import { Endpoint } from '../http/endpoint.js';
import { requestScope } from '../http/actor.js';
import { IntegrityService } from '../integrity/integrity.service.js';
import { ValuationService } from './valuation.service.js';

/** Both reads are limited to admin and auditor by permission, so nothing in them is restricted further. */
@Controller()
export class ValuationController {
  constructor(
    private readonly valuation: ValuationService,
    private readonly integrity: IntegrityService,
  ) {}

  @Endpoint(ep.valuation, { serialize: null })
  get(): Promise<Valuation> {
    return this.valuation.valuation(requestScope().tx);
  }

  @Endpoint(ep.integrity, { serialize: null })
  check(): Promise<IntegrityReport> {
    return this.integrity.check(requestScope().tx);
  }
}
