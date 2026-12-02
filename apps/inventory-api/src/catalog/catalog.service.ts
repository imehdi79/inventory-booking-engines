import { Injectable } from '@nestjs/common';
import type { Item, ItemDetail, StockQuery, StockRow, Warehouse } from '@repo/contracts';
import { AppError, type Tx } from '@repo/server-kit';
import { and, asc, eq, gt } from 'drizzle-orm';
import {
  items,
  lots,
  reorderPoints,
  reservations,
  stockBalances,
  stockLotBalances,
  warehouses,
} from '../db/schema.js';
import { lineValue } from '../domain/decimal.js';
import { toReservation } from '../mappers.js';
import { StockLedger } from '../stock/stock-ledger.js';

type ItemRow = typeof items.$inferSelect;

/** Cost fields are always filled in: the field serializer removes them for roles that may not see them. */
const toItem = (r: ItemRow): Item => ({
  id: r.id,
  sku: r.sku,
  name: r.name,
  unit: r.unit,
  lotTracked: r.lotTracked,
  avgCost: r.avgCost,
  qtyOnBooks: r.qtyOnBooks,
});

/** Read side: warehouses, items and stock levels. Race-demo sandbox items are hidden everywhere. */
@Injectable()
export class CatalogService {
  constructor(private readonly ledger: StockLedger) {}

  async warehouses(tx: Tx): Promise<Warehouse[]> {
    return tx
      .select({ id: warehouses.id, code: warehouses.code, name: warehouses.name })
      .from(warehouses)
      .orderBy(asc(warehouses.code));
  }

  async items(tx: Tx): Promise<Item[]> {
    const rows = await tx
      .select()
      .from(items)
      .where(eq(items.sandbox, false))
      .orderBy(asc(items.sku));
    return rows.map(toItem);
  }

  async itemDetail(tx: Tx, itemId: string): Promise<ItemDetail> {
    const [item] = await tx
      .select()
      .from(items)
      .where(and(eq(items.id, itemId), eq(items.sandbox, false)));
    if (!item) throw new AppError('NOT_FOUND', { detail: 'Item not found' });
    const lotRows = await tx
      .select({
        lotId: lots.id,
        code: lots.code,
        expiryDate: lots.expiryDate,
        warehouseId: stockLotBalances.warehouseId,
        onHand: stockLotBalances.onHand,
      })
      .from(stockLotBalances)
      .innerJoin(lots, eq(lots.id, stockLotBalances.lotId))
      .innerJoin(warehouses, eq(warehouses.id, stockLotBalances.warehouseId))
      .where(and(eq(stockLotBalances.itemId, itemId), gt(stockLotBalances.onHand, 0)))
      .orderBy(asc(lots.expiryDate), asc(warehouses.code));
    const { currency } = await this.ledger.settings(tx);
    const active = await tx
      .select()
      .from(reservations)
      .where(and(eq(reservations.itemId, itemId), eq(reservations.status, 'active')))
      .orderBy(asc(reservations.createdAt));
    return {
      item: toItem(item),
      lots: lotRows.map((l) => ({
        ...l,
        value: { amountMinor: lineValue(l.onHand, item.avgCost), currency },
      })),
      reservations: active.map(toReservation),
    };
  }

  async stock(tx: Tx, q: StockQuery): Promise<StockRow[]> {
    const rows = await tx
      .select({
        itemId: items.id,
        sku: items.sku,
        itemName: items.name,
        unit: items.unit,
        warehouseId: warehouses.id,
        warehouseCode: warehouses.code,
        onHand: stockBalances.onHand,
        reserved: stockBalances.reserved,
        avgCost: items.avgCost,
        reorderPoint: reorderPoints.qty,
      })
      .from(stockBalances)
      .innerJoin(items, eq(items.id, stockBalances.itemId))
      .innerJoin(warehouses, eq(warehouses.id, stockBalances.warehouseId))
      .leftJoin(
        reorderPoints,
        and(
          eq(reorderPoints.itemId, stockBalances.itemId),
          eq(reorderPoints.warehouseId, stockBalances.warehouseId),
        ),
      )
      .where(
        and(eq(items.sandbox, false), q.warehouseId ? eq(warehouses.id, q.warehouseId) : undefined),
      )
      .orderBy(asc(items.sku), asc(warehouses.code));
    const { currency } = await this.ledger.settings(tx);
    const result = rows.map((r): StockRow => {
      const available = r.onHand - r.reserved;
      return {
        ...r,
        available,
        low: r.reorderPoint !== null && available < r.reorderPoint,
        value: { amountMinor: lineValue(r.onHand, r.avgCost), currency },
      };
    });
    return q.lowOnly ? result.filter((r) => r.low) : result;
  }
}
