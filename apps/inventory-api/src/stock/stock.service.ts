import { Injectable } from '@nestjs/common';
import type {
  IssueRequest,
  IssueResult,
  LedgerEntry,
  LedgerQuery,
  ReceiptRequest,
  ReceiptResult,
} from '@repo/contracts';
import { AppError, type Tx } from '@repo/server-kit';
import { and, desc, eq, lt, sql } from 'drizzle-orm';
import { minorToDecimal } from '../domain/decimal.js';
import { movingAverage } from '../domain/moving-average.js';
import { todayUtc } from '../domain/today.js';
import { items, stockMovements } from '../db/schema.js';
import { toMovement } from '../mappers.js';
import { StockLedger, type Actor } from './stock-ledger.js';

const encodeCursor = (seq: bigint): string => Buffer.from(seq.toString()).toString('base64url');
function decodeCursor(cursor: string): bigint {
  try {
    return BigInt(Buffer.from(cursor, 'base64url').toString());
  } catch {
    throw new AppError('VALIDATION_FAILED', {
      errors: [{ path: 'cursor', message: 'Invalid cursor' }],
    });
  }
}

/** Receipts, issues and the ledger view. Every write goes through `StockLedger`. */
@Injectable()
export class StockService {
  constructor(private readonly ledger: StockLedger) {}

  async receive(tx: Tx, actor: Actor, req: ReceiptRequest): Promise<ReceiptResult> {
    await this.ledger.assertWarehouse(tx, req.warehouseId);
    const item = await this.ledger.lockItem(tx, req.itemId);
    if (item.lotTracked && !req.lot)
      throw new AppError('LOT_REQUIRED', { detail: `${item.sku} is lot-tracked: send a lot` });
    if (!item.lotTracked && req.lot)
      throw new AppError('LOT_NOT_ALLOWED', { detail: `${item.sku} is not lot-tracked` });
    if (req.lot && req.lot.expiryDate < todayUtc())
      throw new AppError('LOT_EXPIRED', { detail: `Lot ${req.lot.code} is already expired` });

    const lotId = req.lot ? await this.ledger.findOrCreateLot(tx, actor, item.id, req.lot) : null;
    // A receipt without a price (clerk, A-20) is valued at the current average and leaves it unchanged.
    const priced = req.unitCostMinor !== undefined;
    const movement = await this.ledger.add(tx, actor, item, {
      warehouseId: req.warehouseId,
      lotId,
      qty: req.qty,
      type: 'receipt',
      unitCost: priced ? minorToDecimal(req.unitCostMinor ?? 0) : item.avgCost,
      ref: { type: 'receipt', id: null },
      newAvgCost: priced
        ? movingAverage(item.qtyOnBooks, item.avgCost, req.qty, req.unitCostMinor ?? 0)
        : item.avgCost,
    });
    const { currency } = await this.ledger.settings(tx);
    return { movement: toMovement(movement, currency), lotId };
  }

  async issue(tx: Tx, actor: Actor, req: IssueRequest): Promise<IssueResult> {
    await this.ledger.assertWarehouse(tx, req.warehouseId);
    const item = await this.ledger.lockItem(tx, req.itemId);
    const { picks, movements } = await this.ledger.removeFefo(tx, actor, item, {
      warehouseId: req.warehouseId,
      qty: req.qty,
      type: 'issue',
      ref: { type: 'issue', id: null, note: req.reference ?? null },
    });
    const { currency } = await this.ledger.settings(tx);
    return { picks, movements: movements.map((m) => toMovement(m, currency)) };
  }

  /**
   * Newest first. `runningBalance` is the cumulative quantity up to and including the row: per warehouse
   * when a warehouse is given, else across the item (its quantity on the books, less what is in transit).
   */
  async ledgerPage(
    tx: Tx,
    itemId: string,
    q: LedgerQuery,
  ): Promise<{ items: LedgerEntry[]; nextCursor: string | null }> {
    await this.assertItemVisible(tx, itemId);
    const filter = q.warehouseId
      ? and(eq(stockMovements.itemId, itemId), eq(stockMovements.warehouseId, q.warehouseId))
      : eq(stockMovements.itemId, itemId);
    const withBalance = tx
      .select({
        id: stockMovements.id,
        seq: stockMovements.seq,
        running:
          sql<number>`(sum(${stockMovements.qty}) over (order by ${stockMovements.seq}))::int`.as(
            'running',
          ),
      })
      .from(stockMovements)
      .where(filter)
      .as('w');
    const limit = q.limit;
    const rows = await tx
      .select({ m: stockMovements, running: withBalance.running })
      .from(withBalance)
      .innerJoin(stockMovements, eq(stockMovements.id, withBalance.id))
      .where(q.cursor ? lt(withBalance.seq, decodeCursor(q.cursor)) : undefined)
      .orderBy(desc(withBalance.seq))
      .limit(limit + 1);
    const { currency } = await this.ledger.settings(tx);
    const pageRows = rows.slice(0, limit);
    const last = pageRows[pageRows.length - 1];
    return {
      items: pageRows.map((r) => ({ ...toMovement(r.m, currency), runningBalance: r.running })),
      nextCursor: rows.length > limit && last ? encodeCursor(last.m.seq) : null,
    };
  }

  private async assertItemVisible(tx: Tx, itemId: string): Promise<void> {
    const rows = await tx.select({ id: items.id }).from(items).where(eq(items.id, itemId));
    if (rows.length === 0) throw new AppError('NOT_FOUND', { detail: 'Item not found' });
  }
}
