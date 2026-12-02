import type { FieldPolicy, FieldPolicyRegistry, WritePolicyRegistry } from '../common/policy.js';

/** Money field groups (CONTRACT 5.7): key -> roles that may see it. */
const HOTEL_PRICING = ['hotel_admin', 'revenue_manager', 'agency_manager'] as const;
const SELL_ROLES = ['agency_manager', 'agency_agent'] as const;
const MARGIN_ROLES = ['agency_manager'] as const;

export const BOOKING_MONEY_GROUPS = {
  price: { keys: ['price', 'priceTotal', 'discountBps'], roles: HOTEL_PRICING },
  net: { keys: ['net', 'netTotal', 'penaltyNet'], roles: HOTEL_PRICING },
  sell: { keys: ['sell', 'sellTotal', 'penaltySell', 'markupBps'], roles: SELL_ROLES },
  margin: { keys: ['margin', 'marginTotal'], roles: MARGIN_ROLES },
} as const;

const MONEY_RESTRICTED: Readonly<Record<string, readonly string[]>> = Object.fromEntries(
  Object.values(BOOKING_MONEY_GROUPS).flatMap((g) => g.keys.map((k) => [k, g.roles] as const)),
);

const money = (nested?: Record<string, string>): FieldPolicy => ({
  restricted: MONEY_RESTRICTED,
  ...(nested ? { nested } : {}),
});
const wrapper = (nested: Record<string, string>): FieldPolicy => ({ restricted: {}, nested });

/** Money keys are restricted by name in every resource that carries prices. */
export const BOOKING_FIELD_POLICIES: FieldPolicyRegistry = {
  AvailabilityOption: money({ nights: 'PricedNight' }),
  PricedNight: money(),
  Booking: money(),
  BookingSummary: money(),
  BookingNight: money(),
  CancellationQuote: money(),
  AriCell: money(),
  Contract: money(),
  AvailabilityResult: wrapper({ options: 'AvailabilityOption' }),
  BookingDetail: wrapper({ booking: 'Booking', nights: 'BookingNight' }),
  AriGrid: wrapper({ cells: 'AriCell' }),
};

/** Booking has no write-restricted request fields. */
export const BOOKING_WRITE_POLICIES: WritePolicyRegistry = {};
