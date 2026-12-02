import { describe, expect, it } from 'vitest';
import { cancellationPenalty } from './cancellation.js';
import { isReleaseDue, planRelease } from './allotment-release.js';
import { nightMoney, nightlyPrice } from './pricing.js';
import { evaluateRestrictions } from './restrictions.js';
import { pickSource, roomsLeft } from './rooms.js';
import { quoteStay } from './stay.js';
import { assertTransition, canTransition } from './transitions.js';

const ok = { inventory: { stopSell: false, roomsLeft: 5 }, rate: { minLos: 1, cta: false } };

describe('pricing', () => {
  it('derives NONREF from BAR at -10 percent and applies discount then markup', () => {
    expect(nightlyPrice({ parentRatePlanId: 'p', derivedAdjustmentBps: -1000 }, 12000)).toBe(10800);
    expect(nightlyPrice({ parentRatePlanId: null, derivedAdjustmentBps: null }, 12000)).toBe(12000);
    expect(nightMoney(12000, 1500, 1200)).toEqual({
      price: 12000,
      net: 10200,
      sell: 11424,
      margin: 1224,
    });
  });
});

describe('evaluateRestrictions', () => {
  it('reports reasons in contract order', () => {
    const nights = [
      { inventory: { stopSell: true, roomsLeft: 0 }, rate: { minLos: 3, cta: true } },
      ok,
    ];
    expect(evaluateRestrictions({ rooms: 1 }, nights, true)).toEqual([
      'STOP_SELL',
      'NO_AVAILABILITY',
      'CTA',
      'CTD',
      'MIN_LOS',
    ]);
    expect(evaluateRestrictions({ rooms: 1 }, [ok, ok], false)).toEqual([]);
  });
  it('treats a missing row as NO_AVAILABILITY', () => {
    expect(
      evaluateRestrictions({ rooms: 1 }, [ok, { inventory: null, rate: ok.rate }], false),
    ).toEqual(['NO_AVAILABILITY']);
  });
});

describe('rooms left and source', () => {
  const night = { total: 10, allotted: 4, freeSold: 3, freeHeld: 0 }; // freeLeft 3
  const allot = { allotted: 4, sold: 2, held: 0, released: false }; // allotmentLeft 2
  it('never sums the pools', () => {
    expect(roomsLeft(night, allot, { agency: { allowsFreeSale: true } })).toBe(3);
    expect(pickSource(night, allot, true, 5)).toBeNull(); // 2 + 3 >= 5 but no single pool
    expect(pickSource(night, allot, true, 2)).toBe('allotment');
    expect(pickSource(night, allot, true, 3)).toBe('free');
    expect(pickSource(night, allot, false, 3)).toBeNull();
  });
  it('a released allotment serves nothing; hotels see free capacity only', () => {
    expect(
      roomsLeft(night, { ...allot, released: true }, { agency: { allowsFreeSale: false } }),
    ).toBe(0);
    expect(roomsLeft(night, allot, { agency: null })).toBe(3);
  });
});

describe('cancellation policies', () => {
  const base = {
    checkIn: '2026-06-10',
    rooms: 2,
    firstNight: { net: 100, sell: 120 },
    stay: { net: 300, sell: 360 },
  };
  it('FLEX is free until 2 days before arrival, then charges the first night', () => {
    expect(
      cancellationPenalty('confirmed', 'FLEX_2D_FIRST_NIGHT', { ...base, today: '2026-06-08' })
        .free,
    ).toBe(true);
    expect(
      cancellationPenalty('confirmed', 'FLEX_2D_FIRST_NIGHT', { ...base, today: '2026-06-09' }),
    ).toEqual({
      free: false,
      penaltyNet: 200,
      penaltySell: 240,
    });
  });
  it('NON_REFUNDABLE charges the stay; a hold is free', () => {
    expect(
      cancellationPenalty('confirmed', 'NON_REFUNDABLE', { ...base, today: '2026-01-01' })
        .penaltyNet,
    ).toBe(600);
    expect(
      cancellationPenalty('held', 'NON_REFUNDABLE', { ...base, today: '2026-01-01' }).free,
    ).toBe(true);
  });
});

describe('transitions and release', () => {
  it('follows the registry', () => {
    expect(canTransition('held', 'expired')).toBe(true);
    expect(() => assertTransition('cancelled', 'confirmed')).toThrow();
  });
  it('releases when night - releaseDays <= today and shrinks to usage', () => {
    expect(isReleaseDue('2026-06-10', 7, '2026-06-03')).toBe(true);
    expect(isReleaseDue('2026-06-10', 7, '2026-06-02')).toBe(false);
    expect(planRelease({ allotted: 5, sold: 1, held: 1 })).toEqual({ newAllotted: 2, returned: 3 });
  });
});

describe('quoteStay', () => {
  it('quotes allotment-first sources and money for agencies, price only for hotels', () => {
    const inv = { total: 10, allotted: 2, freeSold: 0, freeHeld: 0, stopSell: false };
    const input = {
      checkIn: '2026-06-10',
      checkOut: '2026-06-12',
      rooms: 1,
      nights: ['2026-06-10', '2026-06-11'].map((night) => ({
        night,
        inventory: inv,
        allotment: { allotted: 2, sold: 0, held: 0, released: false },
        rate: { priceMinor: 10000, minLos: 2, cta: false },
      })),
      departureCtd: false,
      plan: { parentRatePlanId: null, derivedAdjustmentBps: null },
    };
    const agency = quoteStay({
      ...input,
      contract: { discountBps: 1000, markupBps: 1000, allowsFreeSale: true },
    });
    expect(agency.bookable).toBe(true);
    expect(agency.nights[0]).toMatchObject({
      source: 'allotment',
      net: 9000,
      sell: 9900,
      margin: 900,
    });
    const hotel = quoteStay({ ...input, contract: null });
    expect(hotel.nights[0]).toEqual({ night: '2026-06-10', source: null, price: 10000 });
    expect(hotel.roomsLeft).toBe(8);
  });
});
