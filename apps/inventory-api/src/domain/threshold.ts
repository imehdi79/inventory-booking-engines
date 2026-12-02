import { MICRO, toMicro } from './decimal.js';

/**
 * Adjustment threshold (CONTRACT 4.3): posts immediately iff `|qty| x avgCost <= threshold`,
 * compared unrounded (the rounded value is only for display).
 */
export function postsImmediately(qty: number, avgCost: string, thresholdMinor: number): boolean {
  return BigInt(Math.abs(qty)) * toMicro(avgCost) <= BigInt(thresholdMinor) * MICRO;
}
