import { divRoundHalfAwayFromZero } from '@repo/contracts';

/** Scale of `items.avg_cost` and `stock_movements.unit_cost` (NUMERIC(18,6)). */
const SCALE = 6;
export const MICRO = 10n ** BigInt(SCALE);

/** Decimal string -> integer micro-units (value x 10^6). Extra digits beyond scale 6 round half away from zero. */
export function toMicro(decimal: string): bigint {
  const m = /^(-?)(\d+)(?:\.(\d+))?$/.exec(decimal);
  if (!m) throw new RangeError(`not a decimal string: ${decimal}`);
  const frac = m[3] ?? '';
  const base = BigInt(m[2] + frac.slice(0, SCALE).padEnd(SCALE, '0'));
  const rounded = /^[5-9]/.test(frac.slice(SCALE)) ? base + 1n : base;
  return m[1] === '-' ? -rounded : rounded;
}

/** Integer micro-units -> decimal string with exactly 6 decimals. */
export function fromMicro(micro: bigint): string {
  const neg = micro < 0n;
  const abs = neg ? -micro : micro;
  const text = abs.toString().padStart(SCALE + 1, '0');
  return `${neg ? '-' : ''}${text.slice(0, -SCALE)}.${text.slice(-SCALE)}`;
}

/** Whole minor units -> decimal string, e.g. 650 -> "650.000000". */
export const minorToDecimal = (minor: number): string => fromMicro(BigInt(minor) * MICRO);

/** round(|qty| x unitCost) in integer minor units, half away from zero. */
export function lineValue(qty: number, unitCost: string): number {
  const abs = BigInt(Math.abs(qty));
  return Number(divRoundHalfAwayFromZero(abs * toMicro(unitCost), MICRO));
}
