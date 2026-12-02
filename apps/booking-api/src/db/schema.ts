import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  char,
  check,
  date,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';

export * from '@repo/tenancy/schema';
export * from '@repo/server-kit/schema';

const tstz = (name: string) => timestamp(name, { withTimezone: true, mode: 'date' });
const minor = (name: string) => bigint(name, { mode: 'number' });
const nightCol = () => date('night', { mode: 'string' });

// RLS, grants and triggers for every table below live in src/db/sql/*.sql (CONTRACT 5.1).

export const properties = pgTable(
  'properties',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orgId: uuid('org_id').notNull(),
    code: text('code').notNull(),
    name: text('name').notNull(),
    timeZone: text('time_zone').notNull(),
    currency: char('currency', { length: 3 }).notNull(),
    sandbox: boolean('sandbox').notNull().default(false),
    createdAt: tstz('created_at').notNull().defaultNow(),
  },
  (t) => [unique('properties_org_code_key').on(t.orgId, t.code)],
);

export const roomTypes = pgTable(
  'room_types',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orgId: uuid('org_id').notNull(),
    propertyId: uuid('property_id')
      .notNull()
      .references(() => properties.id),
    code: text('code').notNull(),
    name: text('name').notNull(),
    maxOccupancy: integer('max_occupancy').notNull(),
    sandbox: boolean('sandbox').notNull().default(false),
  },
  (t) => [unique('room_types_property_code_key').on(t.propertyId, t.code)],
);

export const ratePlans = pgTable(
  'rate_plans',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orgId: uuid('org_id').notNull(),
    propertyId: uuid('property_id')
      .notNull()
      .references(() => properties.id),
    code: text('code').notNull(),
    name: text('name').notNull(),
    cancellationPolicy: text('cancellation_policy').notNull(),
    parentRatePlanId: uuid('parent_rate_plan_id'),
    derivedAdjustmentBps: integer('derived_adjustment_bps'),
  },
  (t) => [
    unique('rate_plans_property_code_key').on(t.propertyId, t.code),
    check(
      'rate_plans_derived_check',
      sql`(${t.parentRatePlanId} is null) = (${t.derivedAdjustmentBps} is null)`,
    ),
    check(
      'rate_plans_policy_check',
      sql`${t.cancellationPolicy} in ('FLEX_2D_FIRST_NIGHT', 'NON_REFUNDABLE')`,
    ),
  ],
);

export const roomNights = pgTable(
  'room_nights',
  {
    orgId: uuid('org_id').notNull(),
    propertyId: uuid('property_id')
      .notNull()
      .references(() => properties.id),
    roomTypeId: uuid('room_type_id')
      .notNull()
      .references(() => roomTypes.id),
    night: nightCol().notNull(),
    total: integer('total').notNull(),
    allotted: integer('allotted').notNull().default(0),
    freeSold: integer('free_sold').notNull().default(0),
    freeHeld: integer('free_held').notNull().default(0),
    stopSell: boolean('stop_sell').notNull().default(false),
    updatedAt: tstz('updated_at').notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.roomTypeId, t.night] }),
    check(
      'room_nights_nonneg_check',
      sql`${t.total} >= 0 and ${t.allotted} >= 0 and ${t.freeSold} >= 0 and ${t.freeHeld} >= 0`,
    ),
    // BKG-01: free usage and the allotment carve-out never exceed the physical rooms.
    check(
      'room_nights_capacity_check',
      sql`${t.freeSold} + ${t.freeHeld} + ${t.allotted} <= ${t.total}`,
    ),
  ],
);

export const ratePlanNights = pgTable(
  'rate_plan_nights',
  {
    orgId: uuid('org_id').notNull(),
    propertyId: uuid('property_id')
      .notNull()
      .references(() => properties.id),
    ratePlanId: uuid('rate_plan_id')
      .notNull()
      .references(() => ratePlans.id),
    roomTypeId: uuid('room_type_id')
      .notNull()
      .references(() => roomTypes.id),
    night: nightCol().notNull(),
    priceMinor: minor('price_minor').notNull(),
    minLos: integer('min_los').notNull().default(1),
    cta: boolean('cta').notNull().default(false),
    ctd: boolean('ctd').notNull().default(false),
  },
  (t) => [
    primaryKey({ columns: [t.ratePlanId, t.roomTypeId, t.night] }),
    check('rate_plan_nights_check', sql`${t.priceMinor} > 0 and ${t.minLos} >= 1`),
  ],
);

export const contracts = pgTable(
  'contracts',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orgId: uuid('org_id').notNull(),
    agencyOrgId: uuid('agency_org_id').notNull(),
    propertyId: uuid('property_id')
      .notNull()
      .references(() => properties.id),
    discountBps: integer('discount_bps').notNull(),
    allowsFreeSale: boolean('allows_free_sale').notNull(),
    releaseDays: integer('release_days').notNull(),
    createdAt: tstz('created_at').notNull().defaultNow(),
  },
  (t) => [
    unique('contracts_property_agency_key').on(t.propertyId, t.agencyOrgId),
    check('contracts_check', sql`${t.discountBps} between 0 and 10000 and ${t.releaseDays} >= 0`),
  ],
);

export const agencySettings = pgTable(
  'agency_settings',
  {
    orgId: uuid('org_id').primaryKey(),
    markupBps: integer('markup_bps').notNull(),
    currency: char('currency', { length: 3 }),
  },
  (t) => [check('agency_settings_markup_check', sql`${t.markupBps} >= 0`)],
);

export const allotmentNights = pgTable(
  'allotment_nights',
  {
    orgId: uuid('org_id').notNull(),
    agencyOrgId: uuid('agency_org_id').notNull(),
    contractId: uuid('contract_id')
      .notNull()
      .references(() => contracts.id),
    roomTypeId: uuid('room_type_id')
      .notNull()
      .references(() => roomTypes.id),
    night: nightCol().notNull(),
    allotted: integer('allotted').notNull(),
    sold: integer('sold').notNull().default(0),
    held: integer('held').notNull().default(0),
    releasedAt: tstz('released_at'),
  },
  (t) => [
    primaryKey({ columns: [t.contractId, t.roomTypeId, t.night] }),
    check(
      'allotment_nights_nonneg_check',
      sql`${t.allotted} >= 0 and ${t.sold} >= 0 and ${t.held} >= 0`,
    ),
    // BKG-01: allotment usage never exceeds the allotment.
    check('allotment_nights_usage_check', sql`${t.sold} + ${t.held} <= ${t.allotted}`),
  ],
);

export const bookings = pgTable(
  'bookings',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    ref: text('ref').notNull().unique(),
    hotelOrgId: uuid('hotel_org_id').notNull(),
    agencyOrgId: uuid('agency_org_id').notNull(),
    propertyId: uuid('property_id')
      .notNull()
      .references(() => properties.id),
    roomTypeId: uuid('room_type_id')
      .notNull()
      .references(() => roomTypes.id),
    ratePlanId: uuid('rate_plan_id')
      .notNull()
      .references(() => ratePlans.id),
    contractId: uuid('contract_id')
      .notNull()
      .references(() => contracts.id),
    checkIn: date('check_in', { mode: 'string' }).notNull(),
    checkOut: date('check_out', { mode: 'string' }).notNull(),
    rooms: integer('rooms').notNull(),
    guestName: text('guest_name').notNull(),
    status: text('status').notNull(),
    holdExpiresAt: tstz('hold_expires_at').notNull(),
    currency: char('currency', { length: 3 }).notNull(),
    priceTotalMinor: minor('price_total_minor').notNull(),
    netTotalMinor: minor('net_total_minor').notNull(),
    sellTotalMinor: minor('sell_total_minor').notNull(),
    penaltyNetMinor: minor('penalty_net_minor'),
    penaltySellMinor: minor('penalty_sell_minor'),
    paymentChargeId: text('payment_charge_id'),
    createdBy: uuid('created_by').notNull(),
    createdAt: tstz('created_at').notNull().defaultNow(),
    confirmedAt: tstz('confirmed_at'),
    cancelledAt: tstz('cancelled_at'),
    expiredAt: tstz('expired_at'),
    sandbox: boolean('sandbox').notNull().default(false),
  },
  (t) => [
    check('bookings_stay_check', sql`${t.checkOut} > ${t.checkIn} and ${t.rooms} >= 1`),
    check(
      'bookings_status_check',
      sql`${t.status} in ('held', 'confirmed', 'cancelled', 'expired')`,
    ),
    index('bookings_held_expiry_idx')
      .on(t.status, t.holdExpiresAt)
      .where(sql`${t.status} = 'held'`),
    index('bookings_hotel_created_idx').on(t.hotelOrgId, t.createdAt),
    index('bookings_agency_created_idx').on(t.agencyOrgId, t.createdAt),
  ],
);

export const bookingNights = pgTable(
  'booking_nights',
  {
    bookingId: uuid('booking_id')
      .notNull()
      .references(() => bookings.id),
    hotelOrgId: uuid('hotel_org_id').notNull(),
    agencyOrgId: uuid('agency_org_id').notNull(),
    night: nightCol().notNull(),
    source: text('source').notNull(),
    priceMinor: minor('price_minor').notNull(),
    netMinor: minor('net_minor').notNull(),
    sellMinor: minor('sell_minor').notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.bookingId, t.night] }),
    check('booking_nights_source_check', sql`${t.source} in ('allotment', 'free')`),
  ],
);

/** Append-only: app_rw has INSERT and SELECT; a trigger rejects UPDATE and DELETE. `data` never holds money. */
export const bookingEvents = pgTable(
  'booking_events',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    seq: bigint('seq', { mode: 'bigint' }).generatedAlwaysAsIdentity().notNull(),
    bookingId: uuid('booking_id')
      .notNull()
      .references(() => bookings.id),
    hotelOrgId: uuid('hotel_org_id').notNull(),
    agencyOrgId: uuid('agency_org_id').notNull(),
    type: text('type').notNull(),
    fromStatus: text('from_status'),
    toStatus: text('to_status').notNull(),
    actorUserId: uuid('actor_user_id'),
    data: jsonb('data').notNull().default({}),
    createdAt: tstz('created_at').notNull().defaultNow(),
  },
  (t) => [index('booking_events_booking_seq_idx').on(t.bookingId, t.seq)],
);

/** The fake payment provider's own storage. Not a tenant table. */
export const pspCharges = pgTable('psp_charges', {
  bookingId: uuid('booking_id').primaryKey(),
  amountMinor: minor('amount_minor').notNull(),
  currency: char('currency', { length: 3 }).notNull(),
  token: text('token').notNull(),
  createdAt: tstz('created_at').notNull().defaultNow(),
});

/** The mock channel manager's storage (dedupe by event id). Not a tenant table. */
export const channelInbox = pgTable('channel_inbox', {
  eventId: uuid('event_id').primaryKey(),
  type: text('type').notNull(),
  receivedAt: tstz('received_at').notNull().defaultNow(),
  payload: jsonb('payload').notNull(),
});
