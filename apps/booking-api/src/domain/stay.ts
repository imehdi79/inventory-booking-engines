import { addDays, nightsBetween, type NightSource, type RestrictionReason } from '@repo/contracts';
import { nightlyPrice, nightMoney, type PlanRule } from './pricing.js';
import { evaluateRestrictions, type StayNightState } from './restrictions.js';
import {
  pickSource,
  roomsLeft,
  type AllotmentCounters,
  type NightCounters,
  type Seller,
} from './rooms.js';

export interface StayNightData {
  night: string;
  inventory: (NightCounters & { stopSell: boolean }) | null;
  allotment: AllotmentCounters | null;
  /** Base plan row for this night. */
  rate: { priceMinor: number; minLos: number; cta: boolean } | null;
}

export interface StayInput {
  checkIn: string;
  checkOut: string;
  rooms: number;
  nights: readonly StayNightData[];
  departureCtd: boolean;
  plan: PlanRule;
  /** Agency pricing and sources; null for hotel callers (public price only). */
  contract: { discountBps: number; markupBps: number; allowsFreeSale: boolean } | null;
}

export interface QuotedNight {
  night: string;
  source: NightSource | null;
  price?: number;
  net?: number;
  sell?: number;
  margin?: number;
}

export interface StayQuote {
  reasons: RestrictionReason[];
  bookable: boolean;
  roomsLeft: number;
  nights: QuotedNight[];
}

/** Everything search and hold agree on: rooms left, restriction reasons, per-night source and money. */
export function quoteStay(input: StayInput): StayQuote {
  const seller: Seller = {
    agency: input.contract ? { allowsFreeSale: input.contract.allowsFreeSale } : null,
  };
  const count = nightsBetween(input.checkIn, input.checkOut);
  const byNight = new Map(input.nights.map((n) => [n.night, n]));
  const lefts: number[] = [];
  const nights: QuotedNight[] = [];
  const states: StayNightState[] = [];
  for (let i = 0; i < count; i++) {
    const night = addDays(input.checkIn, i);
    const d = byNight.get(night);
    const left = d?.inventory ? roomsLeft(d.inventory, d.allotment, seller) : 0;
    lefts.push(left);
    states.push({
      inventory: d?.inventory ? { stopSell: d.inventory.stopSell, roomsLeft: left } : null,
      rate: d?.rate ? { minLos: d.rate.minLos, cta: d.rate.cta } : null,
    });
    const q: QuotedNight = { night, source: null };
    if (d?.rate) {
      const m = nightMoney(
        nightlyPrice(input.plan, d.rate.priceMinor),
        input.contract?.discountBps ?? 0,
        input.contract?.markupBps ?? 0,
      );
      q.price = m.price;
      if (input.contract) Object.assign(q, { net: m.net, sell: m.sell, margin: m.margin });
    }
    if (d?.inventory && input.contract)
      q.source = pickSource(d.inventory, d.allotment, input.contract.allowsFreeSale, input.rooms);
    nights.push(q);
  }
  const reasons = evaluateRestrictions(input, states, input.departureCtd);
  return {
    reasons,
    bookable: reasons.length === 0,
    roomsLeft: lefts.length ? Math.min(...lefts) : 0,
    nights,
  };
}
