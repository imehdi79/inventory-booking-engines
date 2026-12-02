import { z } from 'zod';
import { CursorQuery } from '../common/pagination.js';
import { CurrencyCode, IsoDate, IsoDateTime, Money, Uuid } from '../common/primitives.js';
import { nightsBetween } from '../common/dates.js';

// Money keys are restricted by role (see policies.ts), so every response lists them as `.optional()`.

export const BookingStatus = z
  .enum(['held', 'confirmed', 'cancelled', 'expired'])
  .meta({ id: 'BookingStatus' });
export type BookingStatus = z.infer<typeof BookingStatus>;

/** Legal state changes (CONTRACT 5.2). */
export const BOOKING_TRANSITIONS: Readonly<Record<BookingStatus, readonly BookingStatus[]>> = {
  held: ['confirmed', 'cancelled', 'expired'],
  confirmed: ['cancelled'],
  cancelled: [],
  expired: [],
};

export const BookingEventType = z
  .enum(['held', 'confirmed', 'cancelled', 'expired'])
  .meta({ id: 'BookingEventType' });
export type BookingEventType = z.infer<typeof BookingEventType>;

/** In the order they are reported. */
export const RestrictionReason = z
  .enum(['STOP_SELL', 'NO_AVAILABILITY', 'CTA', 'CTD', 'MIN_LOS'])
  .meta({ id: 'RestrictionReason' });
export type RestrictionReason = z.infer<typeof RestrictionReason>;

export const CancellationPolicyCode = z
  .enum(['FLEX_2D_FIRST_NIGHT', 'NON_REFUNDABLE'])
  .meta({ id: 'CancellationPolicyCode' });
export type CancellationPolicyCode = z.infer<typeof CancellationPolicyCode>;

/** The three tokens of the fake payment provider. Anything else fails validation (400). */
export const PaymentToken = z
  .enum(['tok_ok', 'tok_declined', 'tok_timeout'])
  .meta({ id: 'PaymentToken' });
export type PaymentToken = z.infer<typeof PaymentToken>;

export const NightSource = z.enum(['allotment', 'free']).meta({ id: 'NightSource' });
export type NightSource = z.infer<typeof NightSource>;

const Weekday = z.number().int().min(1).max(7);
const Bps = z.number().int();

// ---- properties ----

export const Property = z
  .object({
    id: Uuid,
    code: z.string(),
    name: z.string(),
    timeZone: z.string(),
    currency: CurrencyCode,
  })
  .meta({ id: 'Property' });
export type Property = z.infer<typeof Property>;

export const RoomType = z
  .object({
    id: Uuid,
    propertyId: Uuid,
    code: z.string(),
    name: z.string(),
    maxOccupancy: z.number().int(),
  })
  .meta({ id: 'RoomType' });
export type RoomType = z.infer<typeof RoomType>;

export const RatePlan = z
  .object({
    id: Uuid,
    propertyId: Uuid,
    code: z.string(),
    name: z.string(),
    cancellationPolicy: CancellationPolicyCode,
    parentRatePlanId: Uuid.nullable(),
    derivedAdjustmentBps: Bps.nullable(),
  })
  .meta({ id: 'RatePlan' });
export type RatePlan = z.infer<typeof RatePlan>;

export const PropertyDetail = z
  .object({ property: Property, roomTypes: z.array(RoomType), ratePlans: z.array(RatePlan) })
  .meta({ id: 'PropertyDetail' });
export type PropertyDetail = z.infer<typeof PropertyDetail>;

// ---- ARI ----

export const MAX_ARI_NIGHTS = 62;

export const AriQuery = z
  .object({ propertyId: Uuid, from: IsoDate, to: IsoDate })
  .refine((q) => nightsBetween(q.from, q.to) >= 0 && nightsBetween(q.from, q.to) < MAX_ARI_NIGHTS, {
    path: ['to'],
    message: `Range must be 1 to ${MAX_ARI_NIGHTS} nights, from <= to`,
  })
  .meta({ id: 'AriQuery' });
export type AriQuery = z.infer<typeof AriQuery>;

/** One cell per room type, night and base rate plan (derived plans have no cells). */
export const AriCell = z
  .object({
    roomTypeId: Uuid,
    ratePlanId: Uuid,
    night: IsoDate,
    total: z.number().int(),
    allotted: z.number().int(),
    freeSold: z.number().int(),
    freeHeld: z.number().int(),
    stopSell: z.boolean(),
    /** Restricted. Absent when no price row exists for the night. */
    price: Money.optional(),
    minLos: z.number().int(),
    cta: z.boolean(),
    ctd: z.boolean(),
  })
  .meta({ id: 'AriCell' });
export type AriCell = z.infer<typeof AriCell>;

export const AriGrid = z
  .object({ roomTypes: z.array(RoomType), ratePlans: z.array(RatePlan), cells: z.array(AriCell) })
  .meta({ id: 'AriGrid' });
export type AriGrid = z.infer<typeof AriGrid>;

export const AriSet = z
  .object({
    total: z.number().int().min(0).optional(),
    stopSell: z.boolean().optional(),
    priceMinor: z.number().int().positive().optional(),
    minLos: z.number().int().min(1).optional(),
    cta: z.boolean().optional(),
    ctd: z.boolean().optional(),
  })
  .meta({ id: 'AriSet' });
export type AriSet = z.infer<typeof AriSet>;

/** Price and restriction keys need a base `ratePlanId` (else 422 DERIVED_RATE_PLAN_READ_ONLY or 400). */
export const AriUpdateRequest = z
  .object({
    propertyId: Uuid,
    roomTypeId: Uuid,
    ratePlanId: Uuid.optional(),
    from: IsoDate,
    to: IsoDate,
    weekdays: z.array(Weekday).min(1).max(7).optional(),
    set: AriSet,
  })
  .refine((r) => nightsBetween(r.from, r.to) >= 0, {
    path: ['to'],
    message: 'to must not be before from',
  })
  .refine((r) => Object.values(r.set).some((v) => v !== undefined), {
    path: ['set'],
    message: 'Nothing to set',
  })
  .refine(
    (r) =>
      r.ratePlanId !== undefined ||
      (r.set.priceMinor === undefined &&
        r.set.minLos === undefined &&
        r.set.cta === undefined &&
        r.set.ctd === undefined),
    { path: ['ratePlanId'], message: 'ratePlanId is required to set price or restrictions' },
  )
  .meta({ id: 'AriUpdateRequest' });
export type AriUpdateRequest = z.infer<typeof AriUpdateRequest>;

export const AriUpdateResult = z
  .object({ nightsChanged: z.number().int() })
  .meta({ id: 'AriUpdateResult' });
export type AriUpdateResult = z.infer<typeof AriUpdateResult>;

// ---- contracts and allotments ----

export const Contract = z
  .object({
    id: Uuid,
    hotelOrgId: Uuid,
    agencyOrgId: Uuid,
    /** Set for hotel callers. */
    agencyName: z.string().optional(),
    propertyId: Uuid,
    /** Set for agency callers. */
    propertyName: z.string().optional(),
    /** Restricted. */
    discountBps: Bps.optional(),
    allowsFreeSale: z.boolean(),
    releaseDays: z.number().int(),
    createdAt: IsoDateTime,
  })
  .meta({ id: 'Contract' });
export type Contract = z.infer<typeof Contract>;

export const AllotmentQuery = z
  .object({ from: IsoDate, to: IsoDate })
  .refine((q) => nightsBetween(q.from, q.to) >= 0, {
    path: ['to'],
    message: 'to must not be before from',
  })
  .meta({ id: 'AllotmentQuery' });
export type AllotmentQuery = z.infer<typeof AllotmentQuery>;

export const AllotmentRow = z
  .object({
    roomTypeId: Uuid,
    night: IsoDate,
    allotted: z.number().int(),
    sold: z.number().int(),
    held: z.number().int(),
    released: z.boolean(),
  })
  .meta({ id: 'AllotmentRow' });
export type AllotmentRow = z.infer<typeof AllotmentRow>;

export const AllotmentGrid = z
  .object({ rows: z.array(AllotmentRow) })
  .meta({ id: 'AllotmentGrid' });
export type AllotmentGrid = z.infer<typeof AllotmentGrid>;

export const AllotmentSetRequest = z
  .object({ roomTypeId: Uuid, from: IsoDate, to: IsoDate, rooms: z.number().int().min(0) })
  .refine((r) => nightsBetween(r.from, r.to) >= 0, {
    path: ['to'],
    message: 'to must not be before from',
  })
  .meta({ id: 'AllotmentSetRequest' });
export type AllotmentSetRequest = z.infer<typeof AllotmentSetRequest>;

// ---- availability ----

export const AvailabilityQuery = z
  .object({
    propertyId: Uuid,
    checkIn: IsoDate,
    checkOut: IsoDate,
    rooms: z.coerce.number().int().min(1).max(20).default(1),
  })
  .refine((q) => nightsBetween(q.checkIn, q.checkOut) >= 1, {
    path: ['checkOut'],
    message: 'checkOut must be after checkIn',
  })
  .meta({ id: 'AvailabilityQuery' });
export type AvailabilityQuery = z.infer<typeof AvailabilityQuery>;

/** Money of one night, for the caller's role: price (hotel public), net, sell, margin. */
export const PricedNight = z
  .object({
    night: IsoDate,
    price: Money.optional(),
    net: Money.optional(),
    sell: Money.optional(),
    margin: Money.optional(),
  })
  .meta({ id: 'PricedNight' });
export type PricedNight = z.infer<typeof PricedNight>;

/** One per room type and rate plan. */
export const AvailabilityOption = z
  .object({
    roomTypeId: Uuid,
    roomTypeName: z.string(),
    ratePlanId: Uuid,
    ratePlanCode: z.string(),
    cancellationPolicy: CancellationPolicyCode,
    bookable: z.boolean(),
    reasons: z.array(RestrictionReason),
    /** Minimum over the nights of the rooms left for this caller. */
    roomsLeft: z.number().int(),
    nights: z.array(PricedNight),
    priceTotal: Money.optional(),
    netTotal: Money.optional(),
    sellTotal: Money.optional(),
    marginTotal: Money.optional(),
  })
  .meta({ id: 'AvailabilityOption' });
export type AvailabilityOption = z.infer<typeof AvailabilityOption>;

export const AvailabilityResult = z
  .object({ options: z.array(AvailabilityOption) })
  .meta({ id: 'AvailabilityResult' });
export type AvailabilityResult = z.infer<typeof AvailabilityResult>;

// ---- bookings ----

export const HoldRequest = z
  .object({
    propertyId: Uuid,
    roomTypeId: Uuid,
    ratePlanId: Uuid,
    checkIn: IsoDate,
    checkOut: IsoDate,
    rooms: z.number().int().min(1).max(20),
    guestName: z.string().min(1).max(200),
  })
  .refine((r) => nightsBetween(r.checkIn, r.checkOut) >= 1, {
    path: ['checkOut'],
    message: 'checkOut must be after checkIn',
  })
  .meta({ id: 'HoldRequest' });
export type HoldRequest = z.infer<typeof HoldRequest>;

export const ConfirmRequest = z
  .object({ paymentToken: PaymentToken })
  .meta({ id: 'ConfirmRequest' });
export type ConfirmRequest = z.infer<typeof ConfirmRequest>;

export const Booking = z
  .object({
    id: Uuid,
    ref: z.string(),
    hotelOrgId: Uuid,
    agencyOrgId: Uuid,
    propertyId: Uuid,
    roomTypeId: Uuid,
    ratePlanId: Uuid,
    contractId: Uuid,
    checkIn: IsoDate,
    checkOut: IsoDate,
    rooms: z.number().int(),
    guestName: z.string(),
    status: BookingStatus,
    holdExpiresAt: IsoDateTime,
    currency: CurrencyCode,
    /** Restricted: public price. */
    priceTotal: Money.optional(),
    /** Restricted: price minus the contract discount. */
    netTotal: Money.optional(),
    /** Restricted: net plus the agency markup. */
    sellTotal: Money.optional(),
    /** Restricted: sell minus net. */
    marginTotal: Money.optional(),
    penaltyNet: Money.nullable().optional(),
    penaltySell: Money.nullable().optional(),
    paymentChargeId: z.string().nullable(),
    createdBy: Uuid,
    createdAt: IsoDateTime,
    confirmedAt: IsoDateTime.nullable(),
    cancelledAt: IsoDateTime.nullable(),
    expiredAt: IsoDateTime.nullable(),
  })
  .meta({ id: 'Booking' });
export type Booking = z.infer<typeof Booking>;

export const BookingSummary = z
  .object({
    id: Uuid,
    ref: z.string(),
    propertyId: Uuid,
    propertyName: z.string(),
    agencyName: z.string().optional(),
    roomTypeId: Uuid,
    ratePlanId: Uuid,
    checkIn: IsoDate,
    checkOut: IsoDate,
    rooms: z.number().int(),
    guestName: z.string(),
    status: BookingStatus,
    holdExpiresAt: IsoDateTime,
    currency: CurrencyCode,
    priceTotal: Money.optional(),
    netTotal: Money.optional(),
    sellTotal: Money.optional(),
    marginTotal: Money.optional(),
    createdAt: IsoDateTime,
  })
  .meta({ id: 'BookingSummary' });
export type BookingSummary = z.infer<typeof BookingSummary>;

export const BookingNight = z
  .object({
    night: IsoDate,
    source: NightSource,
    price: Money.optional(),
    net: Money.optional(),
    sell: Money.optional(),
    margin: Money.optional(),
  })
  .meta({ id: 'BookingNight' });
export type BookingNight = z.infer<typeof BookingNight>;

/** Audit row. `data` never holds money. */
export const BookingEvent = z
  .object({
    id: Uuid,
    /** bigint, as a string. */
    seq: z.string(),
    bookingId: Uuid,
    type: BookingEventType,
    fromStatus: BookingStatus.nullable(),
    toStatus: BookingStatus,
    actorUserId: Uuid.nullable(),
    data: z.record(z.string(), z.unknown()),
    createdAt: IsoDateTime,
  })
  .meta({ id: 'BookingEvent' });
export type BookingEvent = z.infer<typeof BookingEvent>;

export const BookingDetail = z
  .object({ booking: Booking, nights: z.array(BookingNight), events: z.array(BookingEvent) })
  .meta({ id: 'BookingDetail' });
export type BookingDetail = z.infer<typeof BookingDetail>;

export const CancellationQuote = z
  .object({
    penaltyNet: Money.optional(),
    penaltySell: Money.optional(),
    free: z.boolean(),
    policy: CancellationPolicyCode,
    /** The property's local date the quote was computed for. */
    localDate: IsoDate,
  })
  .meta({ id: 'CancellationQuote' });
export type CancellationQuote = z.infer<typeof CancellationQuote>;

export const BookingQuery = CursorQuery.extend({
  status: BookingStatus.optional(),
  propertyId: Uuid.optional(),
}).meta({ id: 'BookingQuery' });
export type BookingQuery = z.infer<typeof BookingQuery>;

// ---- channel sync ----

export const OutboxStatus = z.enum(['pending', 'delivered', 'dead']).meta({ id: 'OutboxStatus' });
export type OutboxStatus = z.infer<typeof OutboxStatus>;

export const ChannelDelivery = z
  .object({
    id: Uuid,
    attempt: z.number().int(),
    attemptedAt: IsoDateTime,
    httpStatus: z.number().int().nullable(),
    error: z.string().nullable(),
    durationMs: z.number().int(),
  })
  .meta({ id: 'ChannelDelivery' });
export type ChannelDelivery = z.infer<typeof ChannelDelivery>;

export const ChannelEvent = z
  .object({
    id: Uuid,
    type: z.string(),
    status: OutboxStatus,
    attempts: z.number().int(),
    createdAt: IsoDateTime,
    deliveredAt: IsoDateTime.nullable(),
    lastError: z.string().nullable(),
    deliveries: z.array(ChannelDelivery),
  })
  .meta({ id: 'ChannelEvent' });
export type ChannelEvent = z.infer<typeof ChannelEvent>;

export const ChannelEventQuery = CursorQuery.extend({ status: OutboxStatus.optional() }).meta({
  id: 'ChannelEventQuery',
});
export type ChannelEventQuery = z.infer<typeof ChannelEventQuery>;

export const ChannelInboxResult = z
  .object({ received: z.boolean(), duplicate: z.boolean() })
  .meta({ id: 'ChannelInboxResult' });
export type ChannelInboxResult = z.infer<typeof ChannelInboxResult>;

export const BookingRaceRequest = z
  .object({ attempts: z.number().int().min(1).max(100), rooms: z.number().int().min(1).max(20) })
  .meta({ id: 'BookingRaceRequest' });
export type BookingRaceRequest = z.infer<typeof BookingRaceRequest>;
