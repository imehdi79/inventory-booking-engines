import type {
  Adjustment,
  AdjustmentStatus,
  Movement,
  MovementReferenceType,
  MovementType,
  Reservation,
  ReservationStatus,
  Transfer,
  TransferStatus,
} from '@repo/contracts';
import { lineValue } from './domain/decimal.js';
import type { adjustments, reservations, stockMovements, transfers } from './db/schema.js';

type MovementRow = typeof stockMovements.$inferSelect;
type ReservationRow = typeof reservations.$inferSelect;
type TransferRow = typeof transfers.$inferSelect;
type AdjustmentRow = typeof adjustments.$inferSelect;

const iso = (d: Date | null): string | null => (d ? d.toISOString() : null);

/** Cost fields are always filled in here; the field serializer deletes them for roles that may not see them. */
export function toMovement(r: MovementRow, currency: string): Movement {
  return {
    id: r.id,
    seq: r.seq.toString(),
    itemId: r.itemId,
    warehouseId: r.warehouseId,
    lotId: r.lotId,
    type: r.type as MovementType,
    qty: r.qty,
    unitCost: r.unitCost,
    value: { amountMinor: lineValue(r.qty, r.unitCost), currency },
    referenceType: r.referenceType as MovementReferenceType,
    referenceId: r.referenceId,
    note: r.note,
    createdBy: r.createdBy,
    createdAt: r.createdAt.toISOString(),
  };
}

export function toReservation(r: ReservationRow): Reservation {
  return {
    id: r.id,
    itemId: r.itemId,
    warehouseId: r.warehouseId,
    qty: r.qty,
    salesOrderRef: r.salesOrderRef,
    status: r.status as ReservationStatus,
    createdBy: r.createdBy,
    createdAt: r.createdAt.toISOString(),
    closedAt: iso(r.closedAt),
  };
}

/** `avgCost` is the item's current average: the transfer's value is qty x avg, rounded once. */
export function toTransfer(r: TransferRow, avgCost: string, currency: string): Transfer {
  return {
    id: r.id,
    itemId: r.itemId,
    fromWarehouseId: r.fromWarehouseId,
    toWarehouseId: r.toWarehouseId,
    qty: r.qty,
    status: r.status as TransferStatus,
    createdBy: r.createdBy,
    shippedAt: r.shippedAt.toISOString(),
    receivedAt: iso(r.receivedAt),
    cancelledAt: iso(r.cancelledAt),
    closedBy: r.closedBy,
    value: { amountMinor: lineValue(r.qty, avgCost), currency },
  };
}

export function toAdjustment(r: AdjustmentRow, currency: string): Adjustment {
  return {
    id: r.id,
    itemId: r.itemId,
    warehouseId: r.warehouseId,
    lotId: r.lotId,
    qty: r.qty,
    reason: r.reason,
    value: { amountMinor: r.valueMinor, currency },
    status: r.status as AdjustmentStatus,
    requestedBy: r.requestedBy,
    decidedBy: r.decidedBy,
    requestedAt: r.requestedAt.toISOString(),
    decidedAt: iso(r.decidedAt),
  };
}
