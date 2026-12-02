import type { Money } from '@repo/contracts';

export const money = (m: Money): string =>
  new Intl.NumberFormat('en-IE', { style: 'currency', currency: m.currency }).format(
    m.amountMinor / 100,
  );

/** avgCost / unitCost are minor units per unit with scale 6 (display only). */
export const unitCost = (d: string): string =>
  new Intl.NumberFormat('en-IE', {
    style: 'currency',
    currency: 'EUR',
    maximumFractionDigits: 4,
  }).format(Number(d) / 100);

export const dateTime = (iso: string): string => new Date(iso).toLocaleString('en-GB');
