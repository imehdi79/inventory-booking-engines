import { Injectable } from '@nestjs/common';
import type { LotPick, MovementReferenceType, MovementType } from '@repo/contracts';
import { AppError, type Tx } from '@repo/server-kit';
import { and, asc, eq, gt, sql } from 'drizzle-orm';
import { isInsufficient, pickFefo, type LotStock } from '../domain/fefo.js';
import { todayUtc } from '../domain/today.js';
import {
  companySettings,
  items,
  lots,
  stockBalances,
  stockLotBalances,
  stockMovements,
  warehouses,
} from '../db/schema.js';

export interface Actor {
  orgId: string;
  userId: string;
}
export type ItemRow = typeof items.$inferSelect;
export type MovementRow = typeof stockMovements.$inferSelect;

export interface MovementRef {
  type: MovementReferenceType;
  id: string | null;
  note?: string | null;
}

/** Movement types that change the company's quantity on the books (transfers only move stock). */
const CHANGES_BOOKS: ReadonlySet<MovementType> = new Set(['receipt', 'issue', 'adjustment']);

/**
 * The only code that writes the ledger and its projections (ADR-003). Every method assumes the caller
 * holds the `items` row lock (`lockItem`) and runs inside one transaction. Lock order (ADR-004):
 * document -> item -> stock_balances -> stock_lot_balances (expiry order).
 */
@Injectable()
export class StockLedger {
  /** `SELECT ... FOR UPDATE` on the item: serialises all movements of one item (A-06). */
  async lockItem(tx: Tx, itemId: string): Promise<ItemRow> {
    const [row] = await tx.select().from(items).where(eq(items.id, itemId)).for('update');
    if (!row) throw new AppError('NOT_FOUND', { detail: 'Item not found' });
    return row;
  }

  async assertWarehouse(tx: Tx, warehouseId: string): Promise<void> {
    const [row] = await tx
      .select({ id: warehouses.id })
      .from(warehouses)
      .where(eq(warehouses.id, warehouseId));
    if (!row) throw new AppError('NOT_FOUND', { detail: 'Warehouse not found' });
  }

  async settings(tx: Tx): Promise<{ currency: string; adjustmentThresholdMinor: number }> {
    const [row] = await tx
      .select({
        currency: companySettings.currency,
        adjustmentThresholdMinor: companySettings.adjustmentThresholdMinor,
      })
      .from(companySettings);
    return row ?? { currency: 'EUR', adjustmentThresholdMinor: 50000 };
  }

  /** Finds the lot of this item by code, or creates it. A known code with another expiry is a client error. */
  async findOrCreateLot(
    tx: Tx,
    actor: Actor,
    itemId: string,
    lot: { code: string; expiryDate: string },
  ): Promise<string> {
    await tx
      .insert(lots)
      .values({ orgId: actor.orgId, itemId, code: lot.code, expiryDate: lot.expiryDate })
      .onConflictDoNothing({ target: [lots.itemId, lots.code] });
    const [row] = await tx
      .select({ id: lots.id, expiryDate: lots.expiryDate })
      .from(lots)
      .where(and(eq(lots.itemId, itemId), eq(lots.code, lot.code)));
    if (!row) throw new Error('lot vanished after upsert');
    if (row.expiryDate !== lot.expiryDate)
      throw new AppError('VALIDATION_FAILED', {
        detail: `Lot ${lot.code} already exists with expiry ${row.expiryDate}`,
        errors: [{ path: 'lot.expiryDate', message: `Lot expires on ${row.expiryDate}` }],
      });
    return row.id;
  }

  /** Adds stock to one (warehouse, lot) and appends the movement. */
  async add(
    tx: Tx,
    actor: Actor,
    item: ItemRow,
    a: {
      warehouseId: string;
      lotId: string | null;
      qty: number;
      type: 'receipt' | 'transfer_in' | 'adjustment';
      unitCost: string;
      ref: MovementRef;
      /** Receipts that change the moving average pass the new value. */
      newAvgCost?: string;
    },
  ): Promise<MovementRow> {
    await tx
      .insert(stockBalances)
      .values({
        orgId: actor.orgId,
        itemId: item.id,
        warehouseId: a.warehouseId,
        onHand: a.qty,
      })
      .onConflictDoUpdate({
        target: [stockBalances.itemId, stockBalances.warehouseId],
        set: { onHand: sql`${stockBalances.onHand} + ${a.qty}`, updatedAt: sql`now()` },
      });
    if (a.lotId)
      await tx
        .insert(stockLotBalances)
        .values({
          orgId: actor.orgId,
          itemId: item.id,
          warehouseId: a.warehouseId,
          lotId: a.lotId,
          onHand: a.qty,
        })
        .onConflictDoUpdate({
          target: [stockLotBalances.itemId, stockLotBalances.warehouseId, stockLotBalances.lotId],
          set: { onHand: sql`${stockLotBalances.onHand} + ${a.qty}` },
        });
    await this.updateBooks(tx, item.id, a.type, a.qty, a.newAvgCost);
    return this.append(
      tx,
      actor,
      item.id,
      a.warehouseId,
      a.lotId,
      a.type,
      a.qty,
      a.unitCost,
      a.ref,
    );
  }

  /**
   * Removes `qty` picking lots by FEFO (lot-tracked items) or from the plain balance. `fromReservation`
   * consumes the reservation too (fulfil). Throws INSUFFICIENT_STOCK, which rolls the transaction back.
   */
  async removeFefo(
    tx: Tx,
    actor: Actor,
    item: ItemRow,
    a: {
      warehouseId: string;
      qty: number;
      type: 'issue' | 'transfer_out';
      ref: MovementRef;
      fromReservation?: boolean;
    },
  ): Promise<{ picks: LotPick[]; movements: MovementRow[] }> {
    await this.decrementBalance(tx, item.id, a.warehouseId, a.qty, a.fromReservation ?? false);
    await this.updateBooks(tx, item.id, a.type, -a.qty);

    if (!item.lotTracked) {
      const movement = await this.append(
        tx,
        actor,
        item.id,
        a.warehouseId,
        null,
        a.type,
        -a.qty,
        item.avgCost,
        a.ref,
      );
      return {
        picks: [{ lotId: null, lotCode: null, expiryDate: null, qty: a.qty }],
        movements: [movement],
      };
    }

    // Locked in (expiry, lot id) order, the same order FEFO consumes them.
    const stock: LotStock[] = await tx
      .select({
        lotId: stockLotBalances.lotId,
        code: lots.code,
        expiryDate: lots.expiryDate,
        onHand: stockLotBalances.onHand,
      })
      .from(stockLotBalances)
      .innerJoin(lots, eq(lots.id, stockLotBalances.lotId))
      .where(
        and(
          eq(stockLotBalances.itemId, item.id),
          eq(stockLotBalances.warehouseId, a.warehouseId),
          gt(stockLotBalances.onHand, 0),
        ),
      )
      .orderBy(asc(lots.expiryDate), asc(lots.id))
      .for('update', { of: stockLotBalances });

    const picks = pickFefo(stock, a.qty, todayUtc());
    if (isInsufficient(picks))
      throw new AppError('INSUFFICIENT_STOCK', {
        detail: `${picks.missing} unit(s) short: expired lots are never issued`,
      });

    const movements: MovementRow[] = [];
    for (const pick of picks) {
      if (!pick.lotId) throw new Error('lot pick without a lot');
      await this.decrementLot(tx, item.id, a.warehouseId, pick.lotId, pick.qty);
      movements.push(
        await this.append(
          tx,
          actor,
          item.id,
          a.warehouseId,
          pick.lotId,
          a.type,
          -pick.qty,
          item.avgCost,
          a.ref,
        ),
      );
    }
    return { picks, movements };
  }

  /** Removes stock from one named lot (or the plain balance when `lotId` is null): adjustments. */
  async removeFromLot(
    tx: Tx,
    actor: Actor,
    item: ItemRow,
    a: {
      warehouseId: string;
      lotId: string | null;
      qty: number;
      type: 'adjustment';
      ref: MovementRef;
    },
  ): Promise<MovementRow> {
    await this.decrementBalance(tx, item.id, a.warehouseId, a.qty, false);
    if (a.lotId) await this.decrementLot(tx, item.id, a.warehouseId, a.lotId, a.qty);
    await this.updateBooks(tx, item.id, a.type, -a.qty);
    return this.append(
      tx,
      actor,
      item.id,
      a.warehouseId,
      a.lotId,
      a.type,
      -a.qty,
      item.avgCost,
      a.ref,
    );
  }

  /** `UPDATE ... WHERE on_hand - reserved >= q`: 0 rows means not enough available stock (INV-01, INV-04). */
  private async decrementBalance(
    tx: Tx,
    itemId: string,
    warehouseId: string,
    qty: number,
    fromReservation: boolean,
  ): Promise<void> {
    const enough = fromReservation
      ? sql`${stockBalances.onHand} >= ${qty} and ${stockBalances.reserved} >= ${qty}`
      : sql`${stockBalances.onHand} - ${stockBalances.reserved} >= ${qty}`;
    const rows = await tx
      .update(stockBalances)
      .set({
        onHand: sql`${stockBalances.onHand} - ${qty}`,
        ...(fromReservation ? { reserved: sql`${stockBalances.reserved} - ${qty}` } : {}),
        updatedAt: sql`now()`,
      })
      .where(
        and(eq(stockBalances.itemId, itemId), eq(stockBalances.warehouseId, warehouseId), enough),
      )
      .returning({ onHand: stockBalances.onHand });
    if (rows.length === 0)
      throw new AppError('INSUFFICIENT_STOCK', { detail: 'Not enough available stock' });
  }

  private async decrementLot(
    tx: Tx,
    itemId: string,
    warehouseId: string,
    lotId: string,
    qty: number,
  ): Promise<void> {
    const rows = await tx
      .update(stockLotBalances)
      .set({ onHand: sql`${stockLotBalances.onHand} - ${qty}` })
      .where(
        and(
          eq(stockLotBalances.itemId, itemId),
          eq(stockLotBalances.warehouseId, warehouseId),
          eq(stockLotBalances.lotId, lotId),
          sql`${stockLotBalances.onHand} >= ${qty}`,
        ),
      )
      .returning({ onHand: stockLotBalances.onHand });
    if (rows.length === 0)
      throw new AppError('INSUFFICIENT_STOCK', { detail: 'Not enough stock in that lot' });
  }

  private async updateBooks(
    tx: Tx,
    itemId: string,
    type: MovementType,
    delta: number,
    newAvgCost?: string,
  ): Promise<void> {
    if (!CHANGES_BOOKS.has(type)) return;
    await tx
      .update(items)
      .set({
        qtyOnBooks: sql`${items.qtyOnBooks} + ${delta}`,
        ...(newAvgCost === undefined ? {} : { avgCost: newAvgCost }),
      })
      .where(eq(items.id, itemId));
  }

  private async append(
    tx: Tx,
    actor: Actor,
    itemId: string,
    warehouseId: string,
    lotId: string | null,
    type: MovementType,
    qty: number,
    unitCost: string,
    ref: MovementRef,
  ): Promise<MovementRow> {
    const [row] = await tx
      .insert(stockMovements)
      .values({
        orgId: actor.orgId,
        itemId,
        warehouseId,
        lotId,
        type,
        qty,
        unitCost,
        referenceType: ref.type,
        referenceId: ref.id,
        note: ref.note ?? null,
        createdBy: actor.userId,
      })
      .returning();
    if (!row) throw new Error('movement insert returned no row');
    return row;
  }
}
