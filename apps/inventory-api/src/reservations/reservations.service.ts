import { Injectable } from '@nestjs/common';
import type {
  IssueResult,
  Reservation,
  ReservationQuery,
  ReservationRequest,
} from '@repo/contracts';
import { AppError, type Tx } from '@repo/server-kit';
import { and, desc, eq, sql } from 'drizzle-orm';
import { reservations, stockBalances } from '../db/schema.js';
import { assertReservationTransition } from '../domain/transitions.js';
import { toMovement, toReservation } from '../mappers.js';
import { StockLedger, type Actor } from '../stock/stock-ledger.js';

type ReservationRow = typeof reservations.$inferSelect;

@Injectable()
export class ReservationsService {
  constructor(private readonly ledger: StockLedger) {}

  async list(tx: Tx, q: ReservationQuery): Promise<Reservation[]> {
    const rows = await tx
      .select()
      .from(reservations)
      .where(
        and(
          q.itemId ? eq(reservations.itemId, q.itemId) : undefined,
          q.status ? eq(reservations.status, q.status) : undefined,
        ),
      )
      .orderBy(desc(reservations.createdAt), desc(reservations.id));
    return rows.map(toReservation);
  }

  /** Reserved quantity can never exceed what is on hand (INV-01): the update itself is the check. */
  async reserve(tx: Tx, actor: Actor, req: ReservationRequest): Promise<Reservation> {
    await this.ledger.assertWarehouse(tx, req.warehouseId);
    await this.ledger.lockItem(tx, req.itemId);
    await this.adjustReserved(tx, req.itemId, req.warehouseId, req.qty);
    const [row] = await tx
      .insert(reservations)
      .values({
        orgId: actor.orgId,
        itemId: req.itemId,
        warehouseId: req.warehouseId,
        qty: req.qty,
        salesOrderRef: req.salesOrderRef,
        createdBy: actor.userId,
      })
      .returning();
    if (!row) throw new Error('reservation insert returned no row');
    return toReservation(row);
  }

  /** Issue and un-reserve in one transaction. Lots are chosen by FEFO now (A-03). */
  async fulfil(tx: Tx, actor: Actor, id: string): Promise<IssueResult> {
    const reservation = await this.lock(tx, id);
    assertReservationTransition(reservation.status as 'active', 'fulfilled');
    const item = await this.ledger.lockItem(tx, reservation.itemId);
    const { picks, movements } = await this.ledger.removeFefo(tx, actor, item, {
      warehouseId: reservation.warehouseId,
      qty: reservation.qty,
      type: 'issue',
      ref: { type: 'reservation', id: reservation.id, note: reservation.salesOrderRef },
      fromReservation: true,
    });
    await this.close(tx, id, 'fulfilled');
    const { currency } = await this.ledger.settings(tx);
    return { picks, movements: movements.map((m) => toMovement(m, currency)) };
  }

  async release(tx: Tx, _actor: Actor, id: string): Promise<Reservation> {
    const reservation = await this.lock(tx, id);
    assertReservationTransition(reservation.status as 'active', 'released');
    await this.ledger.lockItem(tx, reservation.itemId);
    await this.adjustReserved(tx, reservation.itemId, reservation.warehouseId, -reservation.qty);
    return toReservation(await this.close(tx, id, 'released'));
  }

  private async lock(tx: Tx, id: string): Promise<ReservationRow> {
    const [row] = await tx.select().from(reservations).where(eq(reservations.id, id)).for('update');
    if (!row) throw new AppError('NOT_FOUND', { detail: 'Reservation not found' });
    return row;
  }

  private async close(
    tx: Tx,
    id: string,
    status: 'fulfilled' | 'released',
  ): Promise<ReservationRow> {
    const [row] = await tx
      .update(reservations)
      .set({ status, closedAt: sql`now()` })
      .where(eq(reservations.id, id))
      .returning();
    if (!row) throw new Error('reservation vanished');
    return row;
  }

  /** `delta > 0` reserves (needs on_hand - reserved >= delta); `delta < 0` releases. */
  private async adjustReserved(
    tx: Tx,
    itemId: string,
    warehouseId: string,
    delta: number,
  ): Promise<void> {
    const rows = await tx
      .update(stockBalances)
      .set({ reserved: sql`${stockBalances.reserved} + ${delta}`, updatedAt: sql`now()` })
      .where(
        and(
          eq(stockBalances.itemId, itemId),
          eq(stockBalances.warehouseId, warehouseId),
          delta > 0
            ? sql`${stockBalances.onHand} - ${stockBalances.reserved} >= ${delta}`
            : sql`${stockBalances.reserved} >= ${-delta}`,
        ),
      )
      .returning({ reserved: stockBalances.reserved });
    if (rows.length === 0)
      throw new AppError('INSUFFICIENT_STOCK', { detail: 'Not enough available stock to reserve' });
  }
}
