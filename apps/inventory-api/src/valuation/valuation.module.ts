import { Module } from '@nestjs/common';
import { IntegrityService } from '../integrity/integrity.service.js';
import { StockModule } from '../stock/stock.module.js';
import { ValuationController } from './valuation.controller.js';
import { ValuationService } from './valuation.service.js';

/** Valuation and the integrity check share a controller file but are separate services. */
@Module({
  imports: [StockModule],
  controllers: [ValuationController],
  providers: [ValuationService, IntegrityService],
  exports: [IntegrityService],
})
export class ValuationModule {}
