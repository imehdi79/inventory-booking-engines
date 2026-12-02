import { Module } from '@nestjs/common';
import { StockController } from './stock.controller.js';
import { StockLedger } from './stock-ledger.js';
import { StockService } from './stock.service.js';

@Module({
  controllers: [StockController],
  providers: [StockLedger, StockService],
  exports: [StockLedger, StockService],
})
export class StockModule {}
