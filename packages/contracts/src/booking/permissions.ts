import { z } from 'zod';

export const BookingRole = z
  .enum(['hotel_admin', 'revenue_manager', 'front_desk', 'agency_manager', 'agency_agent'])
  .meta({ id: 'BookingRole' });
export type BookingRole = z.infer<typeof BookingRole>;
export const BOOKING_ROLES = BookingRole.options;

export const BookingPermission = z
  .enum([
    'property.read',
    'ari.read',
    'ari.write',
    'contract.read',
    'allotment.read',
    'allotment.write',
    'availability.search',
    'booking.read',
    'booking.create',
    'booking.confirm',
    'booking.cancel',
    'channel.read',
    'demo.race',
  ])
  .meta({ id: 'BookingPermission' });
export type BookingPermission = z.infer<typeof BookingPermission>;
export const BOOKING_PERMISSIONS = BookingPermission.options;

/** Scope types a role assignment can carry. Exists in the model; no seeded user uses it (A-05). */
export const BOOKING_SCOPE_TYPES = ['property'] as const;

const EVERYONE: readonly BookingPermission[] = [
  'property.read',
  'availability.search',
  'booking.read',
  'demo.race',
];
const HOTEL_ARI: readonly BookingPermission[] = [
  'ari.read',
  'ari.write',
  'allotment.write',
  'contract.read',
  'allotment.read',
  'channel.read',
];

/** Role -> permissions (CONTRACT 5.6). */
export const BOOKING_ROLE_PERMISSIONS: Readonly<Record<BookingRole, readonly BookingPermission[]>> =
  {
    hotel_admin: [...EVERYONE, ...HOTEL_ARI, 'booking.cancel'],
    revenue_manager: [...EVERYONE, ...HOTEL_ARI],
    front_desk: [...EVERYONE, 'ari.read'],
    agency_manager: [
      ...EVERYONE,
      'ari.read',
      'contract.read',
      'allotment.read',
      'booking.create',
      'booking.confirm',
      'booking.cancel',
    ],
    agency_agent: [...EVERYONE, 'booking.create', 'booking.confirm'],
  };
