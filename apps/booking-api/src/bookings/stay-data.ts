import { addDays, nightsBetween } from '@repo/contracts';
import type { Tx } from '@repo/server-kit';
import { and, eq, gte, lte } from 'drizzle-orm';
import type { StayNightData } from '../domain/stay.js';
import { allotmentNights, ratePlanNights, roomNights } from '../db/schema.js';

export type RoomNightRow = typeof roomNights.$inferSelect;
export type AllotmentRow = typeof allotmentNights.$inferSelect;
export type RateRow = typeof ratePlanNights.$inferSelect;

export const stayNights = (checkIn: string, checkOut: string): string[] =>
  Array.from({ length: nightsBetween(checkIn, checkOut) }, (_, i) => addDays(checkIn, i));

/** Base-plan rate rows from check-in to check-out inclusive (the check-out row carries CTD). Not locked. */
export function loadRates(
  tx: Tx,
  a: { propertyId: string; checkIn: string; checkOut: string },
): Promise<RateRow[]> {
  return tx
    .select()
    .from(ratePlanNights)
    .where(
      and(
        eq(ratePlanNights.propertyId, a.propertyId),
        gte(ratePlanNights.night, a.checkIn),
        lte(ratePlanNights.night, a.checkOut),
      ),
    );
}

/** Joins one room type and base plan into the per-night input of `quoteStay`. */
export function stayNightData(a: {
  roomTypeId: string;
  basePlanId: string;
  contractId: string | null;
  checkIn: string;
  checkOut: string;
  inventory: readonly RoomNightRow[];
  allotments: readonly AllotmentRow[];
  rates: readonly RateRow[];
}): { nights: StayNightData[]; departureCtd: boolean } {
  const inv = new Map(
    a.inventory.filter((r) => r.roomTypeId === a.roomTypeId).map((r) => [r.night, r]),
  );
  const al = new Map(
    a.allotments
      .filter((r) => r.roomTypeId === a.roomTypeId && r.contractId === a.contractId)
      .map((r) => [r.night, r]),
  );
  const rate = new Map(
    a.rates
      .filter((r) => r.roomTypeId === a.roomTypeId && r.ratePlanId === a.basePlanId)
      .map((r) => [r.night, r]),
  );
  const nights = stayNights(a.checkIn, a.checkOut).map((night): StayNightData => {
    const i = inv.get(night);
    const l = al.get(night);
    const r = rate.get(night);
    return {
      night,
      inventory: i
        ? {
            total: i.total,
            allotted: i.allotted,
            freeSold: i.freeSold,
            freeHeld: i.freeHeld,
            stopSell: i.stopSell,
          }
        : null,
      allotment: l
        ? { allotted: l.allotted, sold: l.sold, held: l.held, released: l.releasedAt !== null }
        : null,
      rate: r ? { priceMinor: r.priceMinor, minLos: r.minLos, cta: r.cta } : null,
    };
  });
  return { nights, departureCtd: rate.get(a.checkOut)?.ctd ?? false };
}
