import { Injectable } from '@nestjs/common';
import type {
  BookingDetail,
  BookingEvent,
  BookingQuery,
  BookingStatus,
  BookingSummary,
  Page,
} from '@repo/contracts';
import { AppError, type Tx } from '@repo/server-kit';
import { and, desc, eq, sql } from 'drizzle-orm';
import { iso, money, type Actor } from '../common/actor.js';
import { decodeCursor, encodeCursor } from '../common/cursor.js';
import {
  bookingEvents,
  bookingNights,
  bookings,
  organizations,
  properties,
  roomTypes,
} from '../db/schema.js';
import { toBooking } from './booking.service.js';

@Injectable()
export class BookingQueries {
  /** Newest first, keyset pagination on (created_at, id). RLS decides which side sees which row (BKG-10). */
  async list(tx: Tx, actor: Actor, q: BookingQuery): Promise<Page<BookingSummary>> {
    const cur = q.cursor ? decodeCursor<{ t: string; id: string }>(q.cursor) : null;
    const rows = await tx
      .select({ b: bookings, propertyName: properties.name, agencyName: organizations.name })
      .from(bookings)
      .innerJoin(properties, eq(properties.id, bookings.propertyId))
      .innerJoin(roomTypes, eq(roomTypes.id, bookings.roomTypeId))
      .innerJoin(organizations, eq(organizations.id, bookings.agencyOrgId))
      .where(
        and(
          eq(roomTypes.sandbox, false),
          q.status ? eq(bookings.status, q.status) : undefined,
          q.propertyId ? eq(bookings.propertyId, q.propertyId) : undefined,
          cur
            ? sql`(${bookings.createdAt}, ${bookings.id}) < (${cur.t}::timestamptz, ${cur.id}::uuid)`
            : undefined,
        ),
      )
      .orderBy(desc(bookings.createdAt), desc(bookings.id))
      .limit(q.limit + 1);
    const page = rows.slice(0, q.limit);
    const last = page[page.length - 1];
    const hotel = actor.orgKind === 'hotel_group';
    return {
      items: page.map(({ b, propertyName, agencyName }) => {
        const m = (v: number) => money(v, b.currency);
        return {
          id: b.id,
          ref: b.ref,
          propertyId: b.propertyId,
          propertyName,
          ...(hotel ? { agencyName } : {}),
          roomTypeId: b.roomTypeId,
          ratePlanId: b.ratePlanId,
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
          createdAt: iso(b.createdAt),
        };
      }),
      nextCursor:
        rows.length > q.limit && last
          ? encodeCursor({ t: last.b.createdAt.toISOString(), id: last.b.id })
          : null,
    };
  }

  async detail(tx: Tx, id: string): Promise<BookingDetail> {
    const [b] = await tx.select().from(bookings).where(eq(bookings.id, id));
    if (!b) throw new AppError('NOT_FOUND', { detail: 'Booking not found' });
    const nights = await tx
      .select()
      .from(bookingNights)
      .where(eq(bookingNights.bookingId, id))
      .orderBy(bookingNights.night);
    const events = await tx
      .select()
      .from(bookingEvents)
      .where(eq(bookingEvents.bookingId, id))
      .orderBy(bookingEvents.seq);
    const m = (v: number) => money(v, b.currency);
    return {
      booking: toBooking(b),
      nights: nights.map((n) => ({
        night: n.night,
        source: n.source as 'allotment' | 'free',
        price: m(n.priceMinor),
        net: m(n.netMinor),
        sell: m(n.sellMinor),
        margin: m(n.sellMinor - n.netMinor),
      })),
      events: events.map((e): BookingEvent => ({
        id: e.id,
        seq: e.seq.toString(),
        bookingId: e.bookingId,
        type: e.type as BookingEvent['type'],
        fromStatus: e.fromStatus as BookingEvent['fromStatus'],
        toStatus: e.toStatus as BookingEvent['toStatus'],
        actorUserId: e.actorUserId,
        data: e.data as Record<string, unknown>,
        createdAt: iso(e.createdAt),
      })),
    };
  }
}
