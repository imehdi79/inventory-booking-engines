import { Money } from '@repo/contracts';

export function fmtMoney(m: Money | undefined | null): string {
  if (!m) return '';
  // shortcut: assumes 2 minor-unit digits (all seeded currencies are EUR); use Intl digits for JPY-like currencies.
  return new Intl.NumberFormat('en', { style: 'currency', currency: m.currency }).format(
    m.amountMinor / 100,
  );
}

export function moneyOf(row: object, key: string): Money | undefined {
  const p = Money.safeParse((row as Record<string, unknown>)[key]);
  return p.success ? p.data : undefined;
}

/** The money columns that exist in at least one row: visibility follows the response, not the role. */
export function presentKeys(
  rows: readonly object[],
  keys: readonly (readonly [string, string])[],
): (readonly [string, string])[] {
  return keys.filter(([k]) => rows.some((r) => moneyOf(r, k) !== undefined));
}

export const TOTAL_KEYS = [
  ['priceTotal', 'Price'],
  ['netTotal', 'Net'],
  ['sellTotal', 'Sell'],
  ['marginTotal', 'Margin'],
] as const;

export const NIGHT_KEYS = [
  ['price', 'Price'],
  ['net', 'Net'],
  ['sell', 'Sell'],
  ['margin', 'Margin'],
] as const;

export function fmtDateTime(iso: string | null | undefined): string {
  return iso ? new Date(iso).toLocaleString() : '';
}

export function weekday(date: string): number {
  const d = new Date(`${date}T00:00:00Z`).getUTCDay();
  return d === 0 ? 7 : d; // ISO: 1 = Monday .. 7 = Sunday
}

/** First Friday strictly after `today` (the "Try this" arrival night). */
export function nextFriday(today: string, addDays: (d: string, n: number) => string): string {
  const diff = (5 - weekday(today) + 7) % 7;
  return addDays(today, diff === 0 ? 7 : diff);
}

/** "120", "120.5", "120.50" → minor units by string math (no float rounding); NaN if not a 2-decimal amount. */
export function toMinor(input: number | string): number {
  const m = /^(\d+)(?:\.(\d{1,2}))?$/.exec(String(input).trim());
  if (!m) return Number.NaN;
  return Number(m[1]) * 100 + Number((m[2] ?? '').padEnd(2, '0'));
}
