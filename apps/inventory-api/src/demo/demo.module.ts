import { Module } from '@nestjs/common';
import { AdjustmentsModule } from '../adjustments/adjustments.module.js';
import { StockModule } from '../stock/stock.module.js';
import { DemoController } from './demo.controller.js';
import { RaceService } from './race.service.js';

@Module({
  imports: [StockModule, AdjustmentsModule],
  controllers: [DemoController],
  providers: [RaceService],
})
export class DemoModule {}
