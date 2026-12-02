import { Controller } from '@nestjs/common';
import { inventoryEndpoints as ep } from '@repo/contracts';
import type { ItemDetail, Item, StockQuery, StockRow, Warehouse } from '@repo/contracts';
import { Endpoint, ParamsOf, QueryOf } from '../http/endpoint.js';
import { requestScope } from '../http/actor.js';
import { CatalogService } from './catalog.service.js';

@Controller()
export class CatalogController {
  constructor(private readonly catalog: CatalogService) {}

  @Endpoint(ep.listWarehouses, { serialize: null })
  warehouses(): Promise<Warehouse[]> {
    return this.catalog.warehouses(requestScope().tx);
  }

  @Endpoint(ep.listItems, { serialize: 'Item' })
  items(): Promise<Item[]> {
    return this.catalog.items(requestScope().tx);
  }

  @Endpoint(ep.getItem, { serialize: 'ItemDetail' })
  item(@ParamsOf(ep.getItem) params: { itemId: string }): Promise<ItemDetail> {
    return this.catalog.itemDetail(requestScope().tx, params.itemId);
  }

  @Endpoint(ep.listStock, { serialize: 'StockRow' })
  stock(@QueryOf(ep.listStock) q: StockQuery): Promise<StockRow[]> {
    return this.catalog.stock(requestScope().tx, q);
  }
}
