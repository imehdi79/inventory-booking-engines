import { Injectable } from '@nestjs/common';
import type { Adjustment, AdjustmentQuery, AdjustmentRequest } from '@repo/contracts';
import { AppError, type Tx } from '@repo/server-kit';
import { and, desc, eq, sql } from 'drizzle-orm';
import { adjustments, lots } from '../db/schema.js';
import { lineValue } from '../domain/decimal.js';
import { postsImmediately } from '../domain/threshold.js';
import { assertAdjustmentTransition } from '../domain/transitions.js';
import { toAdjustment } from '../mappers.js';
import { StockLedger, type Actor, type ItemRow } from '../stock/stock-ledger.js';

type AdjustmentRow = typeof adjustments.$inferSelect;

/** Stock adjustments with maker-checker (INV-06): large ones wait for someone else to approve. */
@Injectable()
export class AdjustmentsService {
  constructor(private readonly ledger: StockLedger) {}

  async list(tx: Tx, q: AdjustmentQuery): Promise<Adjustment[]> {
    const rows = await tx
      .select()
      .from(adjustments)
      .where(q.status ? eq(adjustments.status, q.status) : undefined)
      .orderBy(desc(adjustments.requestedAt), desc(adjustments.id));
    const { currency } = await this.ledger.settings(tx);
    return rows.map((r) => toAdjustment(r, currency));
  }

  /** `forcePost` skips the threshold (system clean-up such as the race demo, never reachable from HTTP). */
  async request(
    tx: Tx,
    actor: Actor,
    req: AdjustmentRequest,
    opts: { forcePost?: boolean } = {},
  ): Promise<Adjustment> {
    await this.ledger.assertWarehouse(tx, req.warehouseId);
    const item = await this.ledger.lockItem(tx, req.itemId);
    if (item.lotTracked && !req.lotId)
      throw new AppError('LOT_REQUIRED', { detail: `${item.sku} is lot-tracked: send a lotId` });
    if (!item.lotTracked && req.lotId)
      throw new AppError('LOT_NOT_ALLOWED', { detail: `${item.sku} is not lot-tracked` });
    if (req.lotId) {
      const [lot] = await tx
        .select({ id: lots.id })
        .from(lots)
        .where(and(eq(lots.id, req.lotId), eq(lots.itemId, item.id)));
      if (!lot) throw new AppError('NOT_FOUND', { detail: 'Lot not found for this item' });
    }
    const { currency, adjustmentThresholdMinor } = await this.ledger.settings(tx);
    const post =
      opts.forcePost === true || postsImmediately(req.qty, item.avgCost, adjustmentThresholdMinor);
    const [row] = await tx
      .insert(adjustments)
      .values({
        orgId: actor.orgId,
        itemId: item.id,
        warehouseId: req.warehouseId,
        lotId: req.lotId ?? null,
        qty: req.qty,
        reason: req.reason,
        valueMinor: lineValue(req.qty, item.avgCost),
        status: post ? 'posted' : 'pending_approval',
        requestedBy: actor.userId,
      })
      .returning();
    if (!row) throw new Error('adjustment insert returned no row');
    if (post) await this.apply(tx, actor, item, row);
    return toAdjustment(row, currency);
  }

  async approve(tx: Tx, actor: Actor, id: string): Promise<Adjustment> {
    const row = await this.decide(tx, actor, id, 'approved');
    const item = await this.ledger.lockItem(tx, row.itemId);
    await this.apply(tx, actor, item, row);
    return this.reload(tx, id);
  }

  async reject(tx: Tx, actor: Actor, id: string): Promise<Adjustment> {
    await this.decide(tx, actor, id, 'rejected');
    return this.reload(tx, id);
  }

  /** Locks the document, checks the transition and the maker-checker rule, records the decision. */
  private async decide(
    tx: Tx,
    actor: Actor,
    id: string,
    to: 'approved' | 'rejected',
  ): Promise<AdjustmentRow> {
    const [row] = await tx.select().from(adjustments).where(eq(adjustments.id, id)).for('update');
    if (!row) throw new AppError('NOT_FOUND', { detail: 'Adjustment not found' });
    assertAdjustmentTransition(row.status as 'pending_approval', to);
    if (row.requestedBy === actor.userId)
      throw new AppError('APPROVER_SAME_AS_REQUESTER', {
        detail: 'You requested this adjustment; someone else must decide it',
      });
    await tx
      .update(adjustments)
      .set({ status: to, decidedBy: actor.userId, decidedAt: sql`now()` })
      .where(eq(adjustments.id, id));
    return row;
  }

  private async reload(tx: Tx, id: string): Promise<Adjustment> {
    const [row] = await tx.select().from(adjustments).where(eq(adjustments.id, id));
    if (!row) throw new AppError('NOT_FOUND', { detail: 'Adjustment not found' });
    const { currency } = await this.ledger.settings(tx);
    return toAdjustment(row, currency);
  }

  /** Writes the adjustment movement at the item's current average cost. */
  private async apply(tx: Tx, actor: Actor, item: ItemRow, row: AdjustmentRow): Promise<void> {
    const ref = { type: 'adjustment', id: row.id, note: row.reason } as const;
    if (row.qty > 0)
      await this.ledger.add(tx, actor, item, {
        warehouseId: row.warehouseId,
        lotId: row.lotId,
        qty: row.qty,
        type: 'adjustment',
        unitCost: item.avgCost,
        ref,
      });
    else
      await this.ledger.removeFromLot(tx, actor, item, {
        warehouseId: row.warehouseId,
        lotId: row.lotId,
        qty: -row.qty,
        type: 'adjustment',
        ref,
      });
  }
}
