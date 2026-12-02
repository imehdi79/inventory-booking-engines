import { z } from 'zod';
import { CursorQuery } from '../common/pagination.js';
import { DecimalString, IsoDate, IsoDateTime, Money, Uuid } from '../common/primitives.js';
import { LotPick } from './pick.js';

// Response schemas list restricted fields as `.optional()`: the serializer deletes them for roles that may not see them.

export const MovementType = z
  .enum(['receipt', 'issue', 'transfer_out', 'transfer_in', 'adjustment'])
  .meta({ id: 'MovementType' });
export type MovementType = z.infer<typeof MovementType>;

export const MovementReferenceType = z
  .enum(['receipt', 'issue', 'reservation', 'transfer', 'adjustment'])
  .meta({ id: 'MovementReferenceType' });
export type MovementReferenceType = z.infer<typeof MovementReferenceType>;

export const ReservationStatus = z
  .enum(['active', 'fulfilled', 'released'])
  .meta({ id: 'ReservationStatus' });
export type ReservationStatus = z.infer<typeof ReservationStatus>;

export const TransferStatus = z
  .enum(['shipped', 'received', 'cancelled'])
  .meta({ id: 'TransferStatus' });
export type TransferStatus = z.infer<typeof TransferStatus>;

export const AdjustmentStatus = z
  .enum(['posted', 'pending_approval', 'approved', 'rejected'])
  .meta({ id: 'AdjustmentStatus' });
export type AdjustmentStatus = z.infer<typeof AdjustmentStatus>;

/** Legal state changes (CONTRACT 4.2). Anything else is 409 INVALID_TRANSITION. */
export const RESERVATION_TRANSITIONS: Readonly<
  Record<ReservationStatus, readonly ReservationStatus[]>
> = {
  active: ['fulfilled', 'released'],
  fulfilled: [],
  released: [],
};
export const TRANSFER_TRANSITIONS: Readonly<Record<TransferStatus, readonly TransferStatus[]>> = {
  shipped: ['received', 'cancelled'],
  received: [],
  cancelled: [],
};
export const ADJUSTMENT_TRANSITIONS: Readonly<
  Record<AdjustmentStatus, readonly AdjustmentStatus[]>
> = {
  posted: [],
  pending_approval: ['approved', 'rejected'],
  approved: [],
  rejected: [],
};

// ---- catalogue ----

export const Warehouse = z
  .object({ id: Uuid, code: z.string(), name: z.string() })
  .meta({ id: 'Warehouse' });
export type Warehouse = z.infer<typeof Warehouse>;

export const Item = z
  .object({
    id: Uuid,
    sku: z.string(),
    name: z.string(),
    unit: z.string(),
    lotTracked: z.boolean(),
    /** Restricted: minor units per unit, scale 6. */
    avgCost: DecimalString.optional(),
    qtyOnBooks: z.number().int(),
  })
  .meta({ id: 'Item' });
export type Item = z.infer<typeof Item>;

export const LotBalance = z
  .object({
    lotId: Uuid,
    code: z.string(),
    expiryDate: IsoDate,
    warehouseId: Uuid,
    onHand: z.number().int(),
    /** Restricted. */
    value: Money.optional(),
  })
  .meta({ id: 'LotBalance' });
export type LotBalance = z.infer<typeof LotBalance>;

export const Reservation = z
  .object({
    id: Uuid,
    itemId: Uuid,
    warehouseId: Uuid,
    qty: z.number().int().positive(),
    salesOrderRef: z.string(),
    status: ReservationStatus,
    createdBy: Uuid,
    createdAt: IsoDateTime,
    closedAt: IsoDateTime.nullable(),
  })
  .meta({ id: 'Reservation' });
export type Reservation = z.infer<typeof Reservation>;

export const ItemDetail = z
  .object({ item: Item, lots: z.array(LotBalance), reservations: z.array(Reservation) })
  .meta({ id: 'ItemDetail' });
export type ItemDetail = z.infer<typeof ItemDetail>;

export const StockRow = z
  .object({
    itemId: Uuid,
    sku: z.string(),
    itemName: z.string(),
    unit: z.string(),
    warehouseId: Uuid,
    warehouseCode: z.string(),
    onHand: z.number().int(),
    reserved: z.number().int(),
    available: z.number().int(),
    reorderPoint: z.number().int().nullable(),
    low: z.boolean(),
    /** Restricted. */
    avgCost: DecimalString.optional(),
    /** Restricted: onHand x avgCost, rounded. */
    value: Money.optional(),
  })
  .meta({ id: 'StockRow' });
export type StockRow = z.infer<typeof StockRow>;

export const StockQuery = z
  .object({ warehouseId: Uuid.optional(), lowOnly: z.stringbool().optional() })
  .meta({ id: 'StockQuery' });
export type StockQuery = z.infer<typeof StockQuery>;

// ---- ledger ----

export const Movement = z
  .object({
    id: Uuid,
    /** bigint, as a string. */
    seq: z.string(),
    itemId: Uuid,
    warehouseId: Uuid,
    lotId: Uuid.nullable(),
    type: MovementType,
    /** Signed. */
    qty: z.number().int(),
    /** Restricted. */
    unitCost: DecimalString.optional(),
    /** Restricted: |qty| x unitCost, rounded. */
    value: Money.optional(),
    referenceType: MovementReferenceType,
    referenceId: Uuid.nullable(),
    note: z.string().nullable(),
    createdBy: Uuid,
    createdAt: IsoDateTime,
  })
  .meta({ id: 'Movement' });
export type Movement = z.infer<typeof Movement>;

export const LedgerEntry = Movement.extend({ runningBalance: z.number().int() }).meta({
  id: 'LedgerEntry',
});
export type LedgerEntry = z.infer<typeof LedgerEntry>;

export const LedgerQuery = CursorQuery.extend({ warehouseId: Uuid.optional() }).meta({
  id: 'LedgerQuery',
});
export type LedgerQuery = z.infer<typeof LedgerQuery>;

// ---- receive / issue ----

export const LotInput = z
  .object({ code: z.string().min(1).max(64), expiryDate: IsoDate })
  .meta({ id: 'LotInput' });
export type LotInput = z.infer<typeof LotInput>;

export const ReceiptRequest = z
  .object({
    itemId: Uuid,
    warehouseId: Uuid,
    qty: z.number().int().positive(),
    /** Write-restricted: admin and warehouse_manager only (A-20). */
    unitCostMinor: z.number().int().min(0).optional(),
    lot: LotInput.optional(),
  })
  .meta({ id: 'ReceiptRequest' });
export type ReceiptRequest = z.infer<typeof ReceiptRequest>;

export const ReceiptResult = z
  .object({ movement: Movement, lotId: Uuid.nullable() })
  .meta({ id: 'ReceiptResult' });
export type ReceiptResult = z.infer<typeof ReceiptResult>;

export const IssueRequest = z
  .object({
    itemId: Uuid,
    warehouseId: Uuid,
    qty: z.number().int().positive(),
    reference: z.string().max(100).optional(),
  })
  .meta({ id: 'IssueRequest' });
export type IssueRequest = z.infer<typeof IssueRequest>;

export const IssueResult = z
  .object({ picks: z.array(LotPick), movements: z.array(Movement) })
  .meta({ id: 'IssueResult' });
export type IssueResult = z.infer<typeof IssueResult>;

// ---- reservations ----

export const ReservationRequest = z
  .object({
    itemId: Uuid,
    warehouseId: Uuid,
    qty: z.number().int().positive(),
    salesOrderRef: z.string().min(1).max(100),
  })
  .meta({ id: 'ReservationRequest' });
export type ReservationRequest = z.infer<typeof ReservationRequest>;

export const ReservationQuery = z
  .object({ itemId: Uuid.optional(), status: ReservationStatus.optional() })
  .meta({ id: 'ReservationQuery' });
export type ReservationQuery = z.infer<typeof ReservationQuery>;

// ---- transfers ----

export const TransferRequest = z
  .object({
    itemId: Uuid,
    fromWarehouseId: Uuid,
    toWarehouseId: Uuid,
    qty: z.number().int().positive(),
  })
  .refine((t) => t.fromWarehouseId !== t.toWarehouseId, {
    path: ['toWarehouseId'],
    message: 'Source and destination warehouse must differ',
  })
  .meta({ id: 'TransferRequest' });
export type TransferRequest = z.infer<typeof TransferRequest>;

export const Transfer = z
  .object({
    id: Uuid,
    itemId: Uuid,
    fromWarehouseId: Uuid,
    toWarehouseId: Uuid,
    qty: z.number().int().positive(),
    status: TransferStatus,
    createdBy: Uuid,
    shippedAt: IsoDateTime,
    receivedAt: IsoDateTime.nullable(),
    cancelledAt: IsoDateTime.nullable(),
    closedBy: Uuid.nullable(),
    /** Restricted: qty x avgCost, rounded. */
    value: Money.optional(),
  })
  .meta({ id: 'Transfer' });
export type Transfer = z.infer<typeof Transfer>;

export const TransferLot = z
  .object({
    lotId: Uuid.nullable(),
    lotCode: z.string().nullable(),
    qty: z.number().int().positive(),
  })
  .meta({ id: 'TransferLot' });
export type TransferLot = z.infer<typeof TransferLot>;

export const TransferDetail = z
  .object({ transfer: Transfer, lots: z.array(TransferLot) })
  .meta({ id: 'TransferDetail' });
export type TransferDetail = z.infer<typeof TransferDetail>;

export const TransferQuery = z
  .object({ status: TransferStatus.optional() })
  .meta({ id: 'TransferQuery' });
export type TransferQuery = z.infer<typeof TransferQuery>;

// ---- adjustments ----

export const AdjustmentRequest = z
  .object({
    itemId: Uuid,
    warehouseId: Uuid,
    lotId: Uuid.optional(),
    qty: z
      .number()
      .int()
      .refine((n) => n !== 0, { message: 'Quantity must not be 0' }),
    reason: z.string().min(1).max(500),
  })
  .meta({ id: 'AdjustmentRequest' });
export type AdjustmentRequest = z.infer<typeof AdjustmentRequest>;

export const Adjustment = z
  .object({
    id: Uuid,
    itemId: Uuid,
    warehouseId: Uuid,
    lotId: Uuid.nullable(),
    qty: z.number().int(),
    reason: z.string(),
    /** Restricted: round(|qty x avgCost|) at request time. */
    value: Money.optional(),
    status: AdjustmentStatus,
    requestedBy: Uuid,
    decidedBy: Uuid.nullable(),
    requestedAt: IsoDateTime,
    decidedAt: IsoDateTime.nullable(),
  })
  .meta({ id: 'Adjustment' });
export type Adjustment = z.infer<typeof Adjustment>;

export const AdjustmentQuery = z
  .object({ status: AdjustmentStatus.optional() })
  .meta({ id: 'AdjustmentQuery' });
export type AdjustmentQuery = z.infer<typeof AdjustmentQuery>;

// ---- valuation, integrity, race ----

export const Valuation = z
  .object({
    currency: z.string(),
    warehouses: z.array(z.object({ warehouseId: Uuid, code: z.string(), value: Money })),
    inTransit: Money,
    total: Money,
    asOf: IsoDateTime,
  })
  .meta({ id: 'Valuation' });
export type Valuation = z.infer<typeof Valuation>;

export const IntegrityMismatch = z
  .object({
    kind: z.enum(['balance', 'lot_balance', 'reserved', 'qty_on_books']),
    itemId: Uuid,
    warehouseId: Uuid.nullable(),
    lotId: Uuid.nullable(),
    expected: z.number().int(),
    actual: z.number().int(),
  })
  .meta({ id: 'IntegrityMismatch' });
export type IntegrityMismatch = z.infer<typeof IntegrityMismatch>;

export const IntegrityReport = z
  .object({ ok: z.boolean(), checkedAt: IsoDateTime, mismatches: z.array(IntegrityMismatch) })
  .meta({ id: 'IntegrityReport' });
export type IntegrityReport = z.infer<typeof IntegrityReport>;

export const InventoryRaceRequest = z
  .object({ attempts: z.number().int().min(1).max(100), units: z.number().int().min(1).max(50) })
  .meta({ id: 'InventoryRaceRequest' });
export type InventoryRaceRequest = z.infer<typeof InventoryRaceRequest>;
