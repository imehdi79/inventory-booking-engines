import type { LotPick } from '@repo/contracts';

export interface LotStock {
  lotId: string;
  code: string;
  /** `YYYY-MM-DD`. */
  expiryDate: string;
  onHand: number;
}

export interface InsufficientStock {
  insufficient: true;
  /** Units that no non-expired lot could supply. */
  missing: number;
}

export const isInsufficient = (r: LotPick[] | InsufficientStock): r is InsufficientStock =>
  !Array.isArray(r);

/**
 * First-expiry-first-out (INV-05): candidates are lots with stock that are not expired
 * (`expiryDate >= today`, A-19), ordered by expiry then lot id, taken greedily and split across lots.
 */
export function pickFefo(
  lots: readonly LotStock[],
  qty: number,
  today: string,
): LotPick[] | InsufficientStock {
  const candidates = lots
    .filter((l) => l.onHand > 0 && l.expiryDate >= today)
    .sort((a, b) => a.expiryDate.localeCompare(b.expiryDate) || a.lotId.localeCompare(b.lotId));
  const picks: LotPick[] = [];
  let left = qty;
  for (const lot of candidates) {
    if (left === 0) break;
    const take = Math.min(lot.onHand, left);
    picks.push({ lotId: lot.lotId, lotCode: lot.code, expiryDate: lot.expiryDate, qty: take });
    left -= take;
  }
  return left > 0 ? { insufficient: true, missing: left } : picks;
}
