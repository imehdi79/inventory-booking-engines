import { describe, expect, it } from 'vitest';
import { addDays, localDate, nightsBetween } from './dates.js';

describe('localDate', () => {
  it('differs by zone at the same instant', () => {
    const now = new Date('2026-03-10T23:30:00Z');
    expect(localDate('UTC', now)).toBe('2026-03-10');
    expect(localDate('Europe/Lisbon', now)).toBe('2026-03-10');
    expect(localDate('Europe/Vienna', now)).toBe('2026-03-11');
    expect(localDate('Pacific/Auckland', now)).toBe('2026-03-11');
    expect(localDate('America/Los_Angeles', now)).toBe('2026-03-10');
  });

  it('follows the DST switch (Europe/Berlin, spring forward 2026-03-29 01:00Z)', () => {
    // +1 before the switch, +2 after
    expect(localDate('Europe/Berlin', new Date('2026-03-28T22:30:00Z'))).toBe('2026-03-28');
    expect(localDate('Europe/Berlin', new Date('2026-03-28T23:30:00Z'))).toBe('2026-03-29');
    // after the switch (+2): 21:59Z on the 29th is 23:59 local, 22:00Z is midnight of the 30th
    expect(localDate('Europe/Berlin', new Date('2026-03-29T21:59:00Z'))).toBe('2026-03-29');
    expect(localDate('Europe/Berlin', new Date('2026-03-29T22:00:00Z'))).toBe('2026-03-30');
  });

  it('follows the DST switch back (Europe/Lisbon, 2026-10-25 01:00Z)', () => {
    expect(localDate('Europe/Lisbon', new Date('2026-10-24T23:30:00Z'))).toBe('2026-10-25');
    expect(localDate('Europe/Lisbon', new Date('2026-10-25T23:30:00Z'))).toBe('2026-10-25');
    expect(localDate('Europe/Lisbon', new Date('2026-10-26T00:00:00Z'))).toBe('2026-10-26');
  });

  it('handles the year boundary and leap day', () => {
    expect(localDate('Asia/Tokyo', new Date('2026-12-31T15:00:00Z'))).toBe('2027-01-01');
    expect(localDate('UTC', new Date('2028-02-29T12:00:00Z'))).toBe('2028-02-29');
  });

  it('throws on an unknown zone', () => {
    expect(() => localDate('Mars/Olympus', new Date())).toThrow(RangeError);
  });
});

describe('addDays', () => {
  it('crosses month, year and leap day', () => {
    expect(addDays('2026-01-31', 1)).toBe('2026-02-01');
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2028-02-28', 1)).toBe('2028-02-29');
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28');
    expect(addDays('2026-03-29', 0)).toBe('2026-03-29');
  });
  it('is unaffected by DST (date arithmetic is in UTC)', () => {
    expect(addDays('2026-03-28', 2)).toBe('2026-03-30');
    expect(addDays('2026-10-24', 2)).toBe('2026-10-26');
  });
});

describe('nightsBetween', () => {
  it('counts nights', () => {
    expect(nightsBetween('2026-05-01', '2026-05-02')).toBe(1);
    expect(nightsBetween('2026-05-29', '2026-06-02')).toBe(4);
  });
  it('counts across DST changes as whole nights', () => {
    expect(nightsBetween('2026-03-28', '2026-03-30')).toBe(2);
    expect(nightsBetween('2026-10-24', '2026-10-27')).toBe(3);
  });
  it('is 0 for the same day and negative when reversed', () => {
    expect(nightsBetween('2026-05-01', '2026-05-01')).toBe(0);
    expect(nightsBetween('2026-05-03', '2026-05-01')).toBe(-2);
  });
  it('spans a year', () => {
    expect(nightsBetween('2027-01-01', '2028-01-01')).toBe(365);
    expect(nightsBetween('2028-01-01', '2029-01-01')).toBe(366);
  });
});
