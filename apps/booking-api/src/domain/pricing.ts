import { applyBps } from '@repo/contracts';

export interface PlanRule {
  /** Null for a base plan. */
  parentRatePlanId: string | null;
  derivedAdjustmentBps: number | null;
}

/** Base plan: its own price. Derived plan: a rule applied to the parent price (NONREF = -1000 bps). */
export function nightlyPrice(plan: PlanRule, basePriceMinor: number): number {
  return plan.derivedAdjustmentBps === null
    ? basePriceMinor
    : applyBps(basePriceMinor, plan.derivedAdjustmentBps);
}

export interface NightMoney {
  price: number;
  net: number;
  sell: number;
  margin: number;
}

/** Net = price minus the contract discount (A-09); sell = net plus the agency markup; margin = sell - net. */
export function nightMoney(price: number, discountBps: number, markupBps: number): NightMoney {
  const net = applyBps(price, -discountBps);
  const sell = applyBps(net, markupBps);
  return { price, net, sell, margin: sell - net };
}

/** Per-room nightly amounts times rooms. */
export const totalFor = (perRoomNight: readonly number[], rooms: number): number =>
  perRoomNight.reduce((a, b) => a + b, 0) * rooms;
