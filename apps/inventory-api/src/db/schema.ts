import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  char,
  check,
  date,
  index,
  integer,
  numeric,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';
import { organizations } from '@repo/tenancy/schema';

export * from '@repo/tenancy/schema';
export * from '@repo/server-kit/schema';

// RLS, grants and the immutability trigger live in src/db/sql/*.sql (CONTRACT section 1).

const tstz = (name: string) => timestamp(name, { withTimezone: true, mode: 'date' });
const orgId = () => uuid('org_id').notNull();

export const companySettings = pgTable(
  'company_settings',
  {
    orgId: uuid('org_id')
      .primaryKey()
      .references(() => organizations.id),
    currency: char('currency', { length: 3 }).notNull().default('EUR'),
    adjustmentThresholdMinor: bigint('adjustment_threshold_minor', { mode: 'number' })
      .notNull()
      .default(50000),
  },
  (t) => [check('company_settings_threshold_check', sql`${t.adjustmentThresholdMinor} >= 0`)],
);

export const warehouses = pgTable(
  'warehouses',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orgId: orgId(),
    code: text('code').notNull(),
    name: text('name').notNull(),
    createdAt: tstz('created_at').notNull().defaultNow(),
  },
  (t) => [unique('warehouses_org_code_key').on(t.orgId, t.code)],
);

export const items = pgTable(
  'items',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orgId: orgId(),
    sku: text('sku').notNull(),
    name: text('name').notNull(),
    unit: text('unit').notNull(),
    lotTracked: boolean('lot_tracked').notNull(),
    /** Minor units per unit, scale 6. A decimal string, never a float. */
    avgCost: numeric('avg_cost', { precision: 18, scale: 6 }).notNull().default('0'),
    qtyOnBooks: integer('qty_on_books').notNull().default(0),
    sandbox: boolean('sandbox').notNull().default(false),
    createdAt: tstz('created_at').notNull().defaultNow(),
  },
  (t) => [
    unique('items_org_sku_key').on(t.orgId, t.sku),
    check('items_avg_cost_check', sql`${t.avgCost} >= 0`),
    check('items_qty_on_books_check', sql`${t.qtyOnBooks} >= 0`),
  ],
);

export const reorderPoints = pgTable(
  'reorder_points',
  {
    orgId: orgId(),
    itemId: uuid('item_id')
      .notNull()
      .references(() => items.id),
    warehouseId: uuid('warehouse_id')
      .notNull()
      .references(() => warehouses.id),
    qty: integer('qty').notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.itemId, t.warehouseId] }),
    check('reorder_points_qty_check', sql`${t.qty} >= 0`),
  ],
);

export const lots = pgTable(
  'lots',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orgId: orgId(),
    itemId: uuid('item_id')
      .notNull()
      .references(() => items.id),
    code: text('code').notNull(),
    expiryDate: date('expiry_date', { mode: 'string' }).notNull(),
    createdAt: tstz('created_at').notNull().defaultNow(),
  },
  (t) => [unique('lots_item_code_key').on(t.itemId, t.code)],
);

export const stockBalances = pgTable(
  'stock_balances',
  {
    orgId: orgId(),
    itemId: uuid('item_id')
      .notNull()
      .references(() => items.id),
    warehouseId: uuid('warehouse_id')
      .notNull()
      .references(() => warehouses.id),
    onHand: integer('on_hand').notNull().default(0),
    reserved: integer('reserved').notNull().default(0),
    updatedAt: tstz('updated_at').notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.itemId, t.warehouseId] }),
    check('stock_balances_on_hand_check', sql`${t.onHand} >= 0`),
    check('stock_balances_reserved_check', sql`${t.reserved} >= 0`),
    check('stock_balances_reserved_le_on_hand_check', sql`${t.reserved} <= ${t.onHand}`),
  ],
);

export const stockLotBalances = pgTable(
  'stock_lot_balances',
  {
    orgId: orgId(),
    itemId: uuid('item_id')
      .notNull()
      .references(() => items.id),
    warehouseId: uuid('warehouse_id')
      .notNull()
      .references(() => warehouses.id),
    lotId: uuid('lot_id')
      .notNull()
      .references(() => lots.id),
    onHand: integer('on_hand').notNull().default(0),
  },
  (t) => [
    primaryKey({ columns: [t.itemId, t.warehouseId, t.lotId] }),
    index('stock_lot_balances_item_wh_idx').on(t.itemId, t.warehouseId),
    check('stock_lot_balances_on_hand_check', sql`${t.onHand} >= 0`),
  ],
);

export const stockMovements = pgTable(
  'stock_movements',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    seq: bigint('seq', { mode: 'bigint' }).generatedAlwaysAsIdentity().notNull(),
    orgId: orgId(),
    itemId: uuid('item_id')
      .notNull()
      .references(() => items.id),
    warehouseId: uuid('warehouse_id')
      .notNull()
      .references(() => warehouses.id),
    lotId: uuid('lot_id').references(() => lots.id),
    type: text('type').notNull(),
    qty: integer('qty').notNull(),
    unitCost: numeric('unit_cost', { precision: 18, scale: 6 }).notNull(),
    referenceType: text('reference_type').notNull(),
    referenceId: uuid('reference_id'),
    note: text('note'),
    createdBy: uuid('created_by').notNull(),
    createdAt: tstz('created_at').notNull().defaultNow(),
  },
  (t) => [
    index('stock_movements_item_wh_seq_idx').on(t.itemId, t.warehouseId, t.seq),
    index('stock_movements_org_seq_idx').on(t.orgId, t.seq),
    check(
      'stock_movements_type_check',
      sql`${t.type} in ('receipt', 'issue', 'transfer_out', 'transfer_in', 'adjustment')`,
    ),
    check('stock_movements_qty_check', sql`${t.qty} <> 0`),
    check(
      'stock_movements_sign_check',
      sql`(${t.type} in ('receipt', 'transfer_in') and ${t.qty} > 0) or (${t.type} in ('issue', 'transfer_out') and ${t.qty} < 0) or ${t.type} = 'adjustment'`,
    ),
    check(
      'stock_movements_reference_type_check',
      sql`${t.referenceType} in ('receipt', 'issue', 'reservation', 'transfer', 'adjustment')`,
    ),
  ],
);

export const reservations = pgTable(
  'reservations',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orgId: orgId(),
    itemId: uuid('item_id')
      .notNull()
      .references(() => items.id),
    warehouseId: uuid('warehouse_id')
      .notNull()
      .references(() => warehouses.id),
    qty: integer('qty').notNull(),
    salesOrderRef: text('sales_order_ref').notNull(),
    status: text('status').notNull().default('active'),
    createdBy: uuid('created_by').notNull(),
    createdAt: tstz('created_at').notNull().defaultNow(),
    closedAt: tstz('closed_at'),
  },
  (t) => [
    index('reservations_active_idx')
      .on(t.itemId, t.warehouseId)
      .where(sql`${t.status} = 'active'`),
    check('reservations_qty_check', sql`${t.qty} > 0`),
    check('reservations_status_check', sql`${t.status} in ('active', 'fulfilled', 'released')`),
  ],
);

export const transfers = pgTable(
  'transfers',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orgId: orgId(),
    itemId: uuid('item_id')
      .notNull()
      .references(() => items.id),
    fromWarehouseId: uuid('from_warehouse_id')
      .notNull()
      .references(() => warehouses.id),
    toWarehouseId: uuid('to_warehouse_id')
      .notNull()
      .references(() => warehouses.id),
    qty: integer('qty').notNull(),
    status: text('status').notNull().default('shipped'),
    createdBy: uuid('created_by').notNull(),
    shippedAt: tstz('shipped_at').notNull().defaultNow(),
    receivedAt: tstz('received_at'),
    cancelledAt: tstz('cancelled_at'),
    closedBy: uuid('closed_by'),
  },
  (t) => [
    check('transfers_warehouses_differ_check', sql`${t.fromWarehouseId} <> ${t.toWarehouseId}`),
    check('transfers_qty_check', sql`${t.qty} > 0`),
    check('transfers_status_check', sql`${t.status} in ('shipped', 'received', 'cancelled')`),
  ],
);

export const transferLots = pgTable(
  'transfer_lots',
  {
    orgId: orgId(),
    transferId: uuid('transfer_id')
      .notNull()
      .references(() => transfers.id),
    lotId: uuid('lot_id').references(() => lots.id),
    qty: integer('qty').notNull(),
  },
  (t) => [
    unique('transfer_lots_transfer_lot_key').on(t.transferId, t.lotId).nullsNotDistinct(),
    check('transfer_lots_qty_check', sql`${t.qty} > 0`),
  ],
);

export const adjustments = pgTable(
  'adjustments',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orgId: orgId(),
    itemId: uuid('item_id')
      .notNull()
      .references(() => items.id),
    warehouseId: uuid('warehouse_id')
      .notNull()
      .references(() => warehouses.id),
    lotId: uuid('lot_id').references(() => lots.id),
    qty: integer('qty').notNull(),
    reason: text('reason').notNull(),
    valueMinor: bigint('value_minor', { mode: 'number' }).notNull(),
    status: text('status').notNull(),
    requestedBy: uuid('requested_by').notNull(),
    decidedBy: uuid('decided_by'),
    requestedAt: tstz('requested_at').notNull().defaultNow(),
    decidedAt: tstz('decided_at'),
  },
  (t) => [
    check('adjustments_qty_check', sql`${t.qty} <> 0`),
    check(
      'adjustments_status_check',
      sql`${t.status} in ('posted', 'pending_approval', 'approved', 'rejected')`,
    ),
    // INV-06 at the database level.
    check(
      'adjustments_maker_checker_check',
      sql`${t.decidedBy} is null or ${t.decidedBy} <> ${t.requestedBy}`,
    ),
  ],
);

/** Every tenant table of this app, in TRUNCATE order for the demo reset. */
export const APP_TABLES = [
  'adjustments',
  'transfer_lots',
  'transfers',
  'reservations',
  'stock_movements',
  'stock_lot_balances',
  'stock_balances',
  'lots',
  'reorder_points',
  'items',
  'warehouses',
  'company_settings',
] as const;
