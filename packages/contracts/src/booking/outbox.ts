import { z } from 'zod';
import { IsoDate, IsoDateTime, Money, Uuid } from '../common/primitives.js';

const BookingHeld = z.object({
  bookingId: Uuid,
  ref: z.string(),
  propertyId: Uuid,
  roomTypeId: Uuid,
  checkIn: IsoDate,
  checkOut: IsoDate,
  rooms: z.number().int(),
  holdExpiresAt: IsoDateTime,
});

export const BookingHeldPayload = BookingHeld.meta({ id: 'BookingHeldPayload' });
export const BookingConfirmedPayload = BookingHeld.extend({ netTotal: Money }).meta({
  id: 'BookingConfirmedPayload',
});
export const BookingCancelledPayload = z
  .object({ bookingId: Uuid, ref: z.string(), penaltyNet: Money })
  .meta({ id: 'BookingCancelledPayload' });
export const BookingExpiredPayload = z
  .object({ bookingId: Uuid, ref: z.string() })
  .meta({ id: 'BookingExpiredPayload' });
export const AriUpdatedPayload = z
  .object({
    propertyId: Uuid,
    roomTypeId: Uuid.optional(),
    ratePlanId: Uuid.optional(),
    from: IsoDate,
    to: IsoDate,
    weekdays: z.array(z.number().int().min(1).max(7)).optional(),
    fields: z.array(z.string()),
    reason: z.enum(['manual', 'allotment', 'release']),
  })
  .meta({ id: 'AriUpdatedPayload' });

export type BookingHeldPayload = z.infer<typeof BookingHeldPayload>;
export type BookingConfirmedPayload = z.infer<typeof BookingConfirmedPayload>;
export type BookingCancelledPayload = z.infer<typeof BookingCancelledPayload>;
export type BookingExpiredPayload = z.infer<typeof BookingExpiredPayload>;
export type AriUpdatedPayload = z.infer<typeof AriUpdatedPayload>;

const envelope = <T extends string, P extends z.ZodType>(type: T, payload: P, id: string) =>
  z
    .object({
      id: Uuid,
      type: z.literal(type),
      occurredAt: IsoDateTime,
      /** Always the property's hotel group, also when an agency session emitted the event. */
      orgId: Uuid,
      aggregateType: z.string(),
      aggregateId: Uuid,
      payload,
    })
    .meta({ id });

export const OutboxEventType = z
  .enum([
    'booking.held',
    'booking.confirmed',
    'booking.cancelled',
    'booking.expired',
    'ari.updated',
  ])
  .meta({ id: 'OutboxEventType' });
export type OutboxEventType = z.infer<typeof OutboxEventType>;

/** The outbox event as stored, and the body POSTed to the channel. Discriminated on `type`. */
export const OutboxEnvelope = z
  .discriminatedUnion('type', [
    envelope('booking.held', BookingHeldPayload, 'BookingHeldEvent'),
    envelope('booking.confirmed', BookingConfirmedPayload, 'BookingConfirmedEvent'),
    envelope('booking.cancelled', BookingCancelledPayload, 'BookingCancelledEvent'),
    envelope('booking.expired', BookingExpiredPayload, 'BookingExpiredEvent'),
    envelope('ari.updated', AriUpdatedPayload, 'AriUpdatedEvent'),
  ])
  .meta({ id: 'OutboxEnvelope' });
export type OutboxEnvelope = z.infer<typeof OutboxEnvelope>;
