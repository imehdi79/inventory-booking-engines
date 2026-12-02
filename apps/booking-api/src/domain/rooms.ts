import type { NightSource } from '@repo/contracts';

export interface NightCounters {
  total: number;
  allotted: number;
  freeSold: number;
  freeHeld: number;
}

export interface AllotmentCounters {
  allotted: number;
  sold: number;
  held: number;
  released: boolean;
}

export const freeLeft = (n: NightCounters): number =>
  n.total - n.allotted - n.freeSold - n.freeHeld;

/** A released night serves nothing from the allotment, even before the release job shrinks the row. */
export const allotmentLeft = (a: AllotmentCounters | null): number =>
  !a || a.released ? 0 : a.allotted - a.sold - a.held;

export interface Seller {
  /** Null for hotel users, who sell from free capacity only. */
  agency: { allowsFreeSale: boolean } | null;
}

/**
 * Rooms left on one night for this caller. One function shared by search and hold, so they always agree.
 * Agencies get max(allotmentLeft, freeLeft if allowed), never the sum: a night is served from one pool.
 */
export function roomsLeft(n: NightCounters, a: AllotmentCounters | null, who: Seller): number {
  if (!who.agency) return Math.max(0, freeLeft(n));
  return Math.max(0, allotmentLeft(a), who.agency.allowsFreeSale ? freeLeft(n) : 0);
}

/** Allotment first, then free sale if the contract allows it. Null = no pool can serve `rooms`. */
export function pickSource(
  n: NightCounters,
  a: AllotmentCounters | null,
  allowsFreeSale: boolean,
  rooms: number,
): NightSource | null {
  if (allotmentLeft(a) >= rooms) return 'allotment';
  if (allowsFreeSale && freeLeft(n) >= rooms) return 'free';
  return null;
}
