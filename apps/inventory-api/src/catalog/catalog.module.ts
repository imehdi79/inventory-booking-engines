import { Module } from '@nestjs/common';
import { StockModule } from '../stock/stock.module.js';
import { CatalogController } from './catalog.controller.js';
import { CatalogService } from './catalog.service.js';

@Module({ imports: [StockModule], controllers: [CatalogController], providers: [CatalogService] })
export class CatalogModule {}
