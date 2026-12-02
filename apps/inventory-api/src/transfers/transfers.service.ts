import { Injectable } from '@nestjs/common';
import type { Transfer, TransferDetail, TransferQuery, TransferRequest } from '@repo/contracts';
import { AppError, type Tx } from '@repo/server-kit';
import { and, asc, desc, eq, sql } from 'drizzle-orm';
import { items, lots, transferLots, transfers } from '../db/schema.js';
import { assertTransferTransition } from '../domain/transitions.js';
import { toTransfer } from '../mappers.js';
import { StockLedger, type Actor } from '../stock/stock-ledger.js';

@Injectable()
export class TransfersService {
  constructor(private readonly ledger: StockLedger) {}

  async list(tx: Tx, q: TransferQuery): Promise<Transfer[]> {
    const rows = await tx
      .select({ t: transfers, avgCost: items.avgCost })
      .from(transfers)
      .innerJoin(items, eq(items.id, transfers.itemId))
      .where(q.status ? eq(transfers.status, q.status) : undefined)
      .orderBy(desc(transfers.shippedAt), desc(transfers.id));
    const { currency } = await this.ledger.settings(tx);
    return rows.map((r) => toTransfer(r.t, r.avgCost, currency));
  }

  /** Ship: stock leaves the source (`transfer_out`, FEFO) and is in transit until received (INV-07). */
  async ship(tx: Tx, actor: Actor, req: TransferRequest): Promise<TransferDetail> {
    await this.ledger.assertWarehouse(tx, req.fromWarehouseId);
    await this.ledger.assertWarehouse(tx, req.toWarehouseId);
    const item = await this.ledger.lockItem(tx, req.itemId);
    const [transfer] = await tx
      .insert(transfers)
      .values({
        orgId: actor.orgId,
        itemId: req.itemId,
        fromWarehouseId: req.fromWarehouseId,
        toWarehouseId: req.toWarehouseId,
        qty: req.qty,
        createdBy: actor.userId,
      })
      .returning();
    if (!transfer) throw new Error('transfer insert returned no row');
    const { picks } = await this.ledger.removeFefo(tx, actor, item, {
      warehouseId: req.fromWarehouseId,
      qty: req.qty,
      type: 'transfer_out',
      ref: { type: 'transfer', id: transfer.id },
    });
    await tx.insert(transferLots).values(
      picks.map((p) => ({
        orgId: actor.orgId,
        transferId: transfer.id,
        lotId: p.lotId,
        qty: p.qty,
      })),
    );
    return this.detail(tx, transfer.id);
  }

  receive(tx: Tx, actor: Actor, id: string): Promise<TransferDetail> {
    return this.close(tx, actor, id, 'received');
  }

  cancel(tx: Tx, actor: Actor, id: string): Promise<TransferDetail> {
    return this.close(tx, actor, id, 'cancelled');
  }

  /** Receive adds the lots at the destination; cancel puts them back at the source. */
  private async close(
    tx: Tx,
    actor: Actor,
    id: string,
    to: 'received' | 'cancelled',
  ): Promise<TransferDetail> {
    const [transfer] = await tx.select().from(transfers).where(eq(transfers.id, id)).for('update');
    if (!transfer) throw new AppError('NOT_FOUND', { detail: 'Transfer not found' });
    assertTransferTransition(transfer.status as 'shipped', to);
    const item = await this.ledger.lockItem(tx, transfer.itemId);
    const warehouseId = to === 'received' ? transfer.toWarehouseId : transfer.fromWarehouseId;

    const picked = await tx
      .select({ lotId: transferLots.lotId, qty: transferLots.qty })
      .from(transferLots)
      .leftJoin(lots, eq(lots.id, transferLots.lotId))
      .where(eq(transferLots.transferId, id))
      .orderBy(asc(lots.expiryDate), asc(transferLots.lotId));
    for (const p of picked)
      await this.ledger.add(tx, actor, item, {
        warehouseId,
        lotId: p.lotId,
        qty: p.qty,
        type: 'transfer_in',
        unitCost: item.avgCost,
        ref: { type: 'transfer', id },
      });
    await tx
      .update(transfers)
      .set(
        to === 'received'
          ? { status: to, receivedAt: sql`now()`, closedBy: actor.userId }
          : { status: to, cancelledAt: sql`now()`, closedBy: actor.userId },
      )
      .where(and(eq(transfers.id, id), eq(transfers.status, 'shipped')));
    return this.detail(tx, id);
  }

  private async detail(tx: Tx, id: string): Promise<TransferDetail> {
    const [row] = await tx
      .select({ t: transfers, avgCost: items.avgCost })
      .from(transfers)
      .innerJoin(items, eq(items.id, transfers.itemId))
      .where(eq(transfers.id, id));
    if (!row) throw new AppError('NOT_FOUND', { detail: 'Transfer not found' });
    const lotRows = await tx
      .select({ lotId: transferLots.lotId, lotCode: lots.code, qty: transferLots.qty })
      .from(transferLots)
      .leftJoin(lots, eq(lots.id, transferLots.lotId))
      .where(eq(transferLots.transferId, id))
      .orderBy(asc(lots.expiryDate), asc(transferLots.lotId));
    const { currency } = await this.ledger.settings(tx);
    return { transfer: toTransfer(row.t, row.avgCost, currency), lots: lotRows };
  }
}
