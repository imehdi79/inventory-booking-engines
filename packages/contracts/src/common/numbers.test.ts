import { describe, expect, it } from 'vitest';
import { applyBps, divRoundHalfAwayFromZero, roundHalfAwayFromZero } from './numbers.js';

describe('roundHalfAwayFromZero', () => {
  it.each([
    [2.5, 3],
    [-2.5, -3],
    [2.4, 2],
    [-2.4, -2],
    [0.5, 1],
    [-0.5, -1],
    [-0.4, 0],
    [0, 0],
  ])('%s -> %s', (input, expected) => {
    expect(roundHalfAwayFromZero(input)).toBe(expected);
  });

  it('reads decimal strings exactly', () => {
    expect(roundHalfAwayFromZero('125.500000')).toBe(126);
    expect(roundHalfAwayFromZero('125.499999')).toBe(125);
    expect(roundHalfAwayFromZero('-125.500000')).toBe(-126);
    expect(roundHalfAwayFromZero('-0.4')).toBe(0);
    expect(roundHalfAwayFromZero('7')).toBe(7);
    expect(roundHalfAwayFromZero('0.95')).toBe(1);
  });

  it('rejects junk', () => {
    expect(() => roundHalfAwayFromZero('abc')).toThrow(RangeError);
    expect(() => roundHalfAwayFromZero(Number.NaN)).toThrow(RangeError);
  });
});

describe('divRoundHalfAwayFromZero', () => {
  it('rounds halves away from zero', () => {
    expect(divRoundHalfAwayFromZero(5n, 2n)).toBe(3n);
    expect(divRoundHalfAwayFromZero(-5n, 2n)).toBe(-3n);
    expect(divRoundHalfAwayFromZero(4n, 3n)).toBe(1n);
    expect(divRoundHalfAwayFromZero(-4n, 3n)).toBe(-1n);
  });
});

describe('applyBps', () => {
  it('applies a discount (NONREF = BAR -10 %)', () => {
    expect(applyBps(12000, -1000)).toBe(10800);
  });
  it('applies a markup', () => {
    expect(applyBps(10200, 1200)).toBe(11424);
  });
  it('rounds .5 up for positive amounts', () => {
    expect(applyBps(5, 1000)).toBe(6);
    expect(applyBps(15, -1000)).toBe(14); // 13.5 -> 14
  });
  it('rounds .5 away from zero for negative amounts', () => {
    expect(applyBps(-5, 1000)).toBe(-6);
    expect(applyBps(-15, -1000)).toBe(-14);
  });
  it('handles zero and 0 bps', () => {
    expect(applyBps(0, 1500)).toBe(0);
    expect(applyBps(12345, 0)).toBe(12345);
  });
  it('-100 % gives 0, never -0', () => {
    expect(Object.is(applyBps(999, -10000), 0)).toBe(true);
  });
  it('is exact for large amounts where floats are not', () => {
    expect(applyBps(4_000_000_000_000_001, 1)).toBe(4_000_400_000_000_001);
  });
  it('rejects non-integers', () => {
    expect(() => applyBps(1.5, 100)).toThrow(RangeError);
  });
});
