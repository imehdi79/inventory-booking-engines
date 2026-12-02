/** Integer division of `num / den` rounded half away from zero. `den` must be positive. */
export function divRoundHalfAwayFromZero(num: bigint, den: bigint): bigint {
  if (den <= 0n) throw new RangeError('denominator must be positive');
  const neg = num < 0n;
  const abs = neg ? -num : num;
  const q = (2n * abs + den) / (2n * den);
  return neg ? -q : q;
}

/**
 * Rounds to an integer, halves away from zero (-2.5 -> -3, 2.5 -> 3).
 * A string is read as an exact decimal (NUMERIC from Postgres), so no float error creeps in.
 */
export function roundHalfAwayFromZero(value: number | string): number {
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new RangeError('value must be finite');
    const r = Math.sign(value) * Math.round(Math.abs(value));
    return r === 0 ? 0 : r;
  }
  const m = /^(-?)(\d+)(?:\.(\d+))?$/.exec(value);
  if (!m) throw new RangeError(`not a decimal string: ${value}`);
  const sign = m[1] ?? '';
  const frac = m[3] ?? '';
  const r = Number(m[2]) + (/^[5-9]/.test(frac) ? 1 : 0);
  return sign === '-' && r !== 0 ? -r : r;
}

/** `round(amountMinor * (10000 + bps) / 10000)` in BigInt math. `-1000` bps = minus 10 %. */
export function applyBps(amountMinor: number, bps: number): number {
  if (!Number.isInteger(amountMinor) || !Number.isInteger(bps))
    throw new RangeError('integers only');
  return Number(divRoundHalfAwayFromZero(BigInt(amountMinor) * BigInt(10000 + bps), 10000n));
}
