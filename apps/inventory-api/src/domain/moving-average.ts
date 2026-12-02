import { divRoundHalfAwayFromZero } from '@repo/contracts';
import { fromMicro, MICRO, minorToDecimal, toMicro } from './decimal.js';

/**
 * Moving weighted average on receipt (ADR-009):
 * `newAvg = (qtyOnBooks x avg + qty x unitCost) / (qtyOnBooks + qty)`, scale 6, exact integer math.
 * With nothing on the books the new average is the receipt cost.
 */
export function movingAverage(
  qtyOnBooks: number,
  avgCost: string,
  qty: number,
  unitCostMinor: number,
): string {
  if (qty <= 0) throw new RangeError('receipt qty must be positive');
  if (qtyOnBooks <= 0) return minorToDecimal(unitCostMinor);
  const numerator =
    BigInt(qtyOnBooks) * toMicro(avgCost) + BigInt(qty) * BigInt(unitCostMinor) * MICRO;
  return fromMicro(divRoundHalfAwayFromZero(numerator, BigInt(qtyOnBooks + qty)));
}
