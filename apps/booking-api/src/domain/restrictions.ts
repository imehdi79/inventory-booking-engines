import type { RestrictionReason } from '@repo/contracts';

export interface StayNightState {
  /** Null = no room_nights row for the night. */
  inventory: { stopSell: boolean; roomsLeft: number } | null;
  /** Null = no base rate row for the night. */
  rate: { minLos: number; cta: boolean } | null;
}

/**
 * Reasons a stay cannot be booked, in the contract order: STOP_SELL, NO_AVAILABILITY, CTA, CTD, MIN_LOS.
 * `nights` has one entry per night of the stay; `departureCtd` is the CTD flag of the row for the check-out date
 * (a missing row means no CTD). Bookable iff the result is empty.
 */
export function evaluateRestrictions(
  stay: { rooms: number },
  nights: readonly StayNightState[],
  departureCtd: boolean,
): RestrictionReason[] {
  const reasons: RestrictionReason[] = [];
  if (nights.some((n) => n.inventory?.stopSell)) reasons.push('STOP_SELL');
  if (nights.some((n) => !n.inventory || !n.rate || n.inventory.roomsLeft < stay.rooms))
    reasons.push('NO_AVAILABILITY');
  const arrival = nights[0]?.rate;
  if (arrival?.cta) reasons.push('CTA');
  if (departureCtd) reasons.push('CTD');
  if (arrival && nights.length < arrival.minLos) reasons.push('MIN_LOS');
  return reasons;
}
