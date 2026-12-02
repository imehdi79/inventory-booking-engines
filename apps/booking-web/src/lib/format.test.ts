import { describe, expect, it } from 'vitest';
import { toMinor } from './format.js';

describe('toMinor', () => {
  it('converts decimal strings without float error', () => {
    expect(toMinor('120')).toBe(12000);
    expect(toMinor('120.5')).toBe(12050);
    expect(toMinor(1.15)).toBe(115); // Math.round(1.15 * 100) gives 115 too, but 1.005-style inputs differ
    expect(toMinor('0.07')).toBe(7);
  });
  it('rejects more than 2 decimals or junk', () => {
    expect(toMinor('1.005')).toBeNaN();
    expect(toMinor('abc')).toBeNaN();
    expect(toMinor('-5')).toBeNaN();
  });
});
