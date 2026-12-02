import { describe, expect, it } from 'vitest';
import { fromMicro, lineValue, minorToDecimal, toMicro } from './decimal.js';
import { isInsufficient, pickFefo, type LotStock } from './fefo.js';
import { movingAverage } from './moving-average.js';
import { postsImmediately } from './threshold.js';
import {
  assertAdjustmentTransition,
  assertReservationTransition,
  assertTransferTransition,
} from './transitions.js';

describe('decimal', () => {
  it('round-trips scale 6', () => {
    expect(fromMicro(toMicro('125.5'))).toBe('125.500000');
    expect(fromMicro(toMicro('-0.000001'))).toBe('-0.000001');
    expect(minorToDecimal(650)).toBe('650.000000');
  });
  it('rounds a line value half away from zero', () => {
    expect(lineValue(40, '1850.000000')).toBe(74000);
    expect(lineValue(-3, '0.500000')).toBe(2); // 1.5 -> 2
    expect(lineValue(1, '0.499999')).toBe(0);
  });
});

describe('movingAverage', () => {
  it('uses the receipt cost on an empty book', () => {
    expect(movingAverage(0, '0.000000', 10, 650)).toBe('650.000000');
  });
  it('weights by quantity', () => {
    // 10 @ 100 + 30 @ 200 = 7000 / 40 = 175
    expect(movingAverage(10, '100.000000', 30, 200)).toBe('175.000000');
  });
  it('keeps six decimals, rounded half up', () => {
    // (3 x 100 + 1 x 101) / 4 = 100.25 ; (1 x 100 + 2 x 101) / 3 = 100.666667
    expect(movingAverage(3, '100.000000', 1, 101)).toBe('100.250000');
    expect(movingAverage(1, '100.000000', 2, 101)).toBe('100.666667');
  });
});

describe('pickFefo', () => {
  const lots: LotStock[] = [
    { lotId: 'c', code: 'LATE', expiryDate: '2027-04-01', onHand: 400 },
    { lotId: 'a', code: 'EXP', expiryDate: '2026-11-27', onHand: 40 },
    { lotId: 'b', code: 'NEAR', expiryDate: '2026-12-12', onHand: 10 },
  ];
  it('never picks an expired lot, takes the earliest expiry first and splits', () => {
    const r = pickFefo(lots, 30, '2026-12-02');
    expect(isInsufficient(r)).toBe(false);
    expect(r).toEqual([
      { lotId: 'b', lotCode: 'NEAR', expiryDate: '2026-12-12', qty: 10 },
      { lotId: 'c', lotCode: 'LATE', expiryDate: '2027-04-01', qty: 20 },
    ]);
  });
  it('a lot is still usable on its expiry date', () => {
    expect(pickFefo(lots, 5, '2026-12-12')).toEqual([
      { lotId: 'b', lotCode: 'NEAR', expiryDate: '2026-12-12', qty: 5 },
    ]);
  });
  it('reports the shortfall when only expired stock would fill the order', () => {
    expect(pickFefo(lots, 411, '2026-12-02')).toEqual({ insufficient: true, missing: 1 });
  });
  it('breaks expiry ties by lot id', () => {
    const tie: LotStock[] = [
      { lotId: 'y', code: 'Y', expiryDate: '2027-01-01', onHand: 5 },
      { lotId: 'x', code: 'X', expiryDate: '2027-01-01', onHand: 5 },
    ];
    expect(pickFefo(tie, 1, '2026-12-02')).toEqual([
      { lotId: 'x', lotCode: 'X', expiryDate: '2027-01-01', qty: 1 },
    ]);
  });
});

describe('postsImmediately', () => {
  it('compares |qty| x avg with the threshold, unrounded', () => {
    expect(postsImmediately(-27, '1850.000000', 50000)).toBe(true); // 49,950
    expect(postsImmediately(-40, '1850.000000', 50000)).toBe(false); // 74,000
    expect(postsImmediately(10, '5000.000000', 50000)).toBe(true); // exactly the limit
    expect(postsImmediately(10, '5000.000001', 50000)).toBe(false);
  });
});

describe('transition registries', () => {
  it('allow the documented moves only', () => {
    expect(() => assertReservationTransition('active', 'fulfilled')).not.toThrow();
    expect(() => assertReservationTransition('released', 'fulfilled')).toThrow();
    expect(() => assertTransferTransition('shipped', 'received')).not.toThrow();
    expect(() => assertTransferTransition('received', 'cancelled')).toThrow();
    expect(() => assertAdjustmentTransition('pending_approval', 'approved')).not.toThrow();
    expect(() => assertAdjustmentTransition('posted', 'approved')).toThrow();
  });
});
