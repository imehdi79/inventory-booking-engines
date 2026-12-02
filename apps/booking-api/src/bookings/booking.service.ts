import { randomBytes, randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import {
  localDate,
  type Booking,
  type BookingEventType,
  type BookingStatus,
  type CancellationPolicyCode,
  type CancellationQuote,
  type HoldRequest,
  type PaymentToken,
  type RestrictionReason,
} from '@repo/contracts';
import { AppError, enqueueOutbox, type Tx } from '@repo/server-kit';
import { and, eq } from 'drizzle-orm';
import { CLOCK, iso, isoOrNull, money, type Actor, type Clock } from '../common/actor.js';
import {
  agencySettings,
  bookingEvents,
  bookingNights,
  bookings,
  contracts,
  properties,
  ratePlans,
  roomTypes,
} from '../db/schema.js';
import { cancellationPenalty } from '../domain/cancellation.js';
import { quoteStay } from '../domain/stay.js';
import { assertTransition } from '../domain/transitions.js';
import { PaymentProvider } from '../payments/payment-provider.js';
import { lockInventory, MOVES, moveCounters, type NightUse } from './inventory.js';
import { loadRates, stayNightData, stayNights } from './stay-data.js';

export type BookingRow = typeof bookings.$inferSelect;
type NightRow = typeof bookingNights.$inferSelect;

const REF_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const newRef = (): string =>
  'BK-' + Array.from(randomBytes(6), (b) => REF_ALPHABET[b % REF_ALPHABET.length]).join('');

/** The full booking DTO; the field serializer removes the money a role may not see. */
export function toBooking(b: BookingRow): Booking {
  const m = (v: number) => money(v, b.currency);
  return {
    id: b.id,
    ref: b.ref,
    hotelOrgId: b.hotelOrgId,
    agencyOrgId: b.agencyOrgId,
    propertyId: b.propertyId,
    roomTypeId: b.roomTypeId,
    ratePlanId: b.ratePlanId,
    contractId: b.contractId,
    checkIn: b.checkIn,
    checkOut: b.checkOut,
    rooms: b.rooms,
    guestName: b.guestName,
    status: b.status as BookingStatus,
    holdExpiresAt: iso(b.holdExpiresAt),
    currency: b.currency,
    priceTotal: m(b.priceTotalMinor),
    netTotal: m(b.netTotalMinor),
    sellTotal: m(b.sellTotalMinor),
    marginTotal: m(b.sellTotalMinor - b.netTotalMinor),
    penaltyNet: b.penaltyNetMinor === null ? null : m(b.penaltyNetMinor),
    penaltySell: b.penaltySellMinor === null ? null : m(b.penaltySellMinor),
    paymentChargeId: b.paymentChargeId,
    createdBy: b.createdBy,
    createdAt: iso(b.createdAt),
    confirmedAt: isoOrNull(b.confirmedAt),
    cancelledAt: isoOrNull(b.cancelledAt),
    expiredAt: isoOrNull(b.expiredAt),
  };
}

export interface ChangeRecord {
  booking: BookingRow;
  type: BookingEventType;
  from: BookingStatus | null;
  to: BookingStatus;
  actorUserId: string | null;
  data?: Record<string, unknown>;
  outbox: { type: string; payload: unknown };
  at: Date;
}

/** One audit event and one outbox event, in the caller transaction (BKG-06, BKG-07). Outbox org = the hotel. */
export async function recordChange(tx: Tx, c: ChangeRecord): Promise<void> {
  await tx.insert(bookingEvents).values({
    bookingId: c.booking.id,
    hotelOrgId: c.booking.hotelOrgId,
    agencyOrgId: c.booking.agencyOrgId,
    type: c.type,
    fromStatus: c.from,
    toStatus: c.to,
    actorUserId: c.actorUserId,
    data: c.data ?? {},
    createdAt: c.at,
  });
  await enqueueOutbox(tx, {
    orgId: c.booking.hotelOrgId,
    type: c.outbox.type,
    aggregateType: 'booking',
    aggregateId: c.booking.id,
    payload: c.outbox.payload,
  });
}

export const heldPayload = (b: BookingRow) => ({
  bookingId: b.id,
  ref: b.ref,
  propertyId: b.propertyId,
  roomTypeId: b.roomTypeId,
  checkIn: b.checkIn,
  checkOut: b.checkOut,
  rooms: b.rooms,
  holdExpiresAt: iso(b.holdExpiresAt),
});

export const nightUses = (b: BookingRow, nights: readonly NightRow[]): NightUse[] =>
  nights.map((n) => ({
    roomTypeId: b.roomTypeId,
    contractId: b.contractId,
    night: n.night,
    source: n.source as NightUse['source'],
    rooms: b.rooms,
  }));

@Injectable()
export class BookingService {
  constructor(
    @Inject(CLOCK) private readonly clock: Clock,
    private readonly payments: PaymentProvider,
    private readonly holdTtlSeconds: number,
  ) {}

  /** Takes every night of the stay or none (BKG-02): lock, evaluate, increment, insert, all in `tx`. */
  async hold(tx: Tx, actor: Actor, req: HoldRequest): Promise<Booking> {
    if (actor.orgKind !== 'agency')
      throw new AppError('FORBIDDEN', { detail: 'Only agencies book' });
    const now = this.clock.now();
    const [property] = await tx.select().from(properties).where(eq(properties.id, req.propertyId));
    const [contract] = property
      ? await tx
          .select()
          .from(contracts)
          .where(and(eq(contracts.propertyId, property.id), eq(contracts.agencyOrgId, actor.orgId)))
      : [];
    if (!property || !contract) throw new AppError('NOT_FOUND', { detail: 'Property not found' });
    const [roomType] = await tx
      .select()
      .from(roomTypes)
      .where(and(eq(roomTypes.id, req.roomTypeId), eq(roomTypes.propertyId, property.id)));
    const [plan] = await tx
      .select()
      .from(ratePlans)
      .where(and(eq(ratePlans.id, req.ratePlanId), eq(ratePlans.propertyId, property.id)));
    if (!roomType || !plan)
      throw new AppError('NOT_FOUND', { detail: 'Room type or rate plan not found' });
    const [settings] = await tx
      .select()
      .from(agencySettings)
      .where(eq(agencySettings.orgId, actor.orgId));

    const uses = stayNights(req.checkIn, req.checkOut).map((night) => ({
      roomTypeId: roomType.id,
      contractId: contract.id,
      night,
    }));
    const locked = await lockInventory(tx, uses);
    const rates = await loadRates(tx, {
      propertyId: property.id,
      checkIn: req.checkIn,
      checkOut: req.checkOut,
    });
    const data = stayNightData({
      roomTypeId: roomType.id,
      basePlanId: plan.parentRatePlanId ?? plan.id,
      contractId: contract.id,
      checkIn: req.checkIn,
      checkOut: req.checkOut,
      inventory: locked.nights,
      allotments: locked.allotments,
      rates,
    });
    const quote = quoteStay({
      checkIn: req.checkIn,
      checkOut: req.checkOut,
      rooms: req.rooms,
      ...data,
      plan,
      contract: {
        discountBps: contract.discountBps,
        markupBps: settings?.markupBps ?? 0,
        allowsFreeSale: contract.allowsFreeSale,
      },
    });
    if (!quote.bookable) {
      const restrictions = quote.reasons.filter((r) => r !== 'NO_AVAILABILITY');
      if (restrictions.length > 0)
        throw new AppError('RESTRICTION_VIOLATED', {
          detail: `Stay not bookable: ${quote.reasons.join(', ')}`,
          extensions: { reasons: quote.reasons satisfies RestrictionReason[] },
        });
      throw new AppError('NO_AVAILABILITY', { detail: 'Not enough rooms for every night' });
    }

    const id = randomUUID();
    const sum = (pick: 'price' | 'net' | 'sell') =>
      quote.nights.reduce((a, n) => a + (n[pick] ?? 0), 0) * req.rooms;
    const row: typeof bookings.$inferInsert = {
      id,
      ref: newRef(),
      hotelOrgId: property.orgId,
      agencyOrgId: actor.orgId,
      propertyId: property.id,
      roomTypeId: roomType.id,
      ratePlanId: plan.id,
      contractId: contract.id,
      checkIn: req.checkIn,
      checkOut: req.checkOut,
      rooms: req.rooms,
      guestName: req.guestName,
      status: 'held',
      holdExpiresAt: new Date(now.getTime() + this.holdTtlSeconds * 1000),
      currency: property.currency,
      priceTotalMinor: sum('price'),
      netTotalMinor: sum('net'),
      sellTotalMinor: sum('sell'),
      createdBy: actor.userId,
      createdAt: now,
      sandbox: roomType.sandbox,
    };
    const [booking] = await tx.insert(bookings).values(row).returning();
    if (!booking) throw new AppError('INTERNAL');
    await tx.insert(bookingNights).values(
      quote.nights.map((n) => ({
        bookingId: id,
        hotelOrgId: property.orgId,
        agencyOrgId: actor.orgId,
        night: n.night,
        source: n.source ?? 'free',
        priceMinor: n.price ?? 0,
        netMinor: n.net ?? 0,
        sellMinor: n.sell ?? 0,
      })),
    );
    const bookedNights = quote.nights.map((n) => ({ night: n.night, source: n.source ?? 'free' }));
    await moveCounters(
      tx,
      bookedNights.map((n) => ({
        roomTypeId: roomType.id,
        contractId: contract.id,
        night: n.night,
        source: n.source,
        rooms: req.rooms,
      })),
      MOVES.hold,
      now,
    );
    await recordChange(tx, {
      booking,
      type: 'held',
      from: null,
      to: 'held',
      actorUserId: actor.userId,
      data: { rooms: req.rooms, checkIn: req.checkIn, checkOut: req.checkOut },
      outbox: { type: 'booking.held', payload: heldPayload(booking) },
      at: now,
    });
    return toBooking(booking);
  }

  /** Locks the booking, rejects an expired hold, charges (idempotent by booking id), moves held -> sold. */
  async confirm(tx: Tx, actor: Actor, bookingId: string, token: PaymentToken): Promise<Booking> {
    const now = this.clock.now();
    const b = await this.lockBooking(tx, bookingId);
    if (b.agencyOrgId !== actor.orgId)
      throw new AppError('NOT_FOUND', { detail: 'Booking not found' });
    if (b.status === 'expired' || (b.status === 'held' && b.holdExpiresAt <= now))
      throw new AppError('HOLD_EXPIRED', { detail: 'The hold has expired' });
    assertTransition(b.status as BookingStatus, 'confirmed');

    // The booking row lock is held across the call (A-11); the provider uses its own pool.
    const { chargeId } = await this.payments.charge({
      bookingId: b.id,
      amountMinor: b.sellTotalMinor,
      currency: b.currency,
      token,
    });

    const nights = await tx.select().from(bookingNights).where(eq(bookingNights.bookingId, b.id));
    const uses = nightUses(b, nights);
    await lockInventory(tx, uses);
    await moveCounters(tx, uses, MOVES.confirm, now);
    const [updated] = await tx
      .update(bookings)
      .set({ status: 'confirmed', confirmedAt: now, paymentChargeId: chargeId })
      .where(eq(bookings.id, b.id))
      .returning();
    if (!updated) throw new AppError('INTERNAL');
    await recordChange(tx, {
      booking: updated,
      type: 'confirmed',
      from: 'held',
      to: 'confirmed',
      actorUserId: actor.userId,
      data: { chargeId },
      outbox: {
        type: 'booking.confirmed',
        payload: {
          ...heldPayload(updated),
          netTotal: money(updated.netTotalMinor, updated.currency),
        },
      },
      at: now,
    });
    return toBooking(updated);
  }

  /** Penalty for cancelling now, by the rate plan policy at the property local date. */
  async quote(tx: Tx, bookingId: string): Promise<CancellationQuote> {
    const [b] = await tx.select().from(bookings).where(eq(bookings.id, bookingId));
    if (!b) throw new AppError('NOT_FOUND', { detail: 'Booking not found' });
    return this.quoteFor(tx, b, this.clock.now());
  }

  private async quoteFor(tx: Tx, b: BookingRow, now: Date): Promise<CancellationQuote> {
    const [property] = await tx.select().from(properties).where(eq(properties.id, b.propertyId));
    const [plan] = await tx.select().from(ratePlans).where(eq(ratePlans.id, b.ratePlanId));
    if (!property || !plan) throw new AppError('NOT_FOUND');
    const nights = await tx
      .select()
      .from(bookingNights)
      .where(eq(bookingNights.bookingId, b.id))
      .orderBy(bookingNights.night);
    const today = localDate(property.timeZone, now);
    const first = nights[0];
    const policy = plan.cancellationPolicy as CancellationPolicyCode;
    const p = cancellationPenalty(b.status, policy, {
      checkIn: b.checkIn,
      today,
      rooms: b.rooms,
      firstNight: { net: first?.netMinor ?? 0, sell: first?.sellMinor ?? 0 },
      stay: {
        net: nights.reduce((a, n) => a + n.netMinor, 0),
        sell: nights.reduce((a, n) => a + n.sellMinor, 0),
      },
    });
    return {
      penaltyNet: money(p.penaltyNet, b.currency),
      penaltySell: money(p.penaltySell, b.currency),
      free: p.free,
      policy,
      localDate: today,
    };
  }

  /** held or confirmed -> cancelled; releases the nights (never touching `allotted`) and records the penalty. */
  async cancel(tx: Tx, actor: Actor, bookingId: string): Promise<Booking> {
    const now = this.clock.now();
    const b = await this.lockBooking(tx, bookingId);
    const from = b.status as BookingStatus;
    assertTransition(from, 'cancelled');
    const q = await this.quoteFor(tx, b, now);
    const nights = await tx.select().from(bookingNights).where(eq(bookingNights.bookingId, b.id));
    const uses = nightUses(b, nights);
    await lockInventory(tx, uses);
    await moveCounters(tx, uses, from === 'held' ? MOVES.releaseHeld : MOVES.releaseSold, now);
    const [updated] = await tx
      .update(bookings)
      .set({
        status: 'cancelled',
        cancelledAt: now,
        penaltyNetMinor: q.penaltyNet?.amountMinor ?? 0,
        penaltySellMinor: q.penaltySell?.amountMinor ?? 0,
      })
      .where(eq(bookings.id, b.id))
      .returning();
    if (!updated) throw new AppError('INTERNAL');
    await recordChange(tx, {
      booking: updated,
      type: 'cancelled',
      from,
      to: 'cancelled',
      actorUserId: actor.userId,
      data: { policy: q.policy, free: q.free },
      outbox: {
        type: 'booking.cancelled',
        payload: {
          bookingId: updated.id,
          ref: updated.ref,
          penaltyNet: money(updated.penaltyNetMinor ?? 0, updated.currency),
        },
      },
      at: now,
    });
    return toBooking(updated);
  }

  private async lockBooking(tx: Tx, id: string): Promise<BookingRow> {
    const [b] = await tx.select().from(bookings).where(eq(bookings.id, id)).for('update');
    if (!b) throw new AppError('NOT_FOUND', { detail: 'Booking not found' });
    return b;
  }
}
