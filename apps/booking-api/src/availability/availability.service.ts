import { Injectable } from '@nestjs/common';
import type {
  AvailabilityOption,
  AvailabilityQuery,
  AvailabilityResult,
  CancellationPolicyCode,
} from '@repo/contracts';
import { AppError, type Tx } from '@repo/server-kit';
import { and, eq, gte, lt } from 'drizzle-orm';
import { money, type Actor } from '../common/actor.js';
import {
  agencySettings,
  allotmentNights,
  contracts,
  properties,
  ratePlans,
  roomNights,
  roomTypes,
} from '../db/schema.js';
import { quoteStay } from '../domain/stay.js';
import { loadRates, stayNightData } from '../bookings/stay-data.js';

@Injectable()
export class AvailabilityService {
  /** Same `quoteStay` as hold, without locks: per room type x rate plan, bookable or the reasons why not. */
  async search(tx: Tx, actor: Actor, q: AvailabilityQuery): Promise<AvailabilityResult> {
    const [property] = await tx.select().from(properties).where(eq(properties.id, q.propertyId));
    if (!property) throw new AppError('NOT_FOUND', { detail: 'Property not found' });
    const agency = actor.orgKind === 'agency';
    const [contract] = agency
      ? await tx
          .select()
          .from(contracts)
          .where(and(eq(contracts.propertyId, property.id), eq(contracts.agencyOrgId, actor.orgId)))
      : [];
    if (agency && !contract) throw new AppError('NOT_FOUND', { detail: 'Property not found' });
    const [settings] = agency
      ? await tx.select().from(agencySettings).where(eq(agencySettings.orgId, actor.orgId))
      : [];

    const rts = await tx
      .select()
      .from(roomTypes)
      .where(and(eq(roomTypes.propertyId, property.id), eq(roomTypes.sandbox, false)))
      .orderBy(roomTypes.code);
    const plans = await tx
      .select()
      .from(ratePlans)
      .where(eq(ratePlans.propertyId, property.id))
      .orderBy(ratePlans.code);
    const inventory = await tx
      .select()
      .from(roomNights)
      .where(
        and(
          eq(roomNights.propertyId, property.id),
          gte(roomNights.night, q.checkIn),
          lt(roomNights.night, q.checkOut),
        ),
      );
    const allotments = contract
      ? await tx
          .select()
          .from(allotmentNights)
          .where(
            and(
              eq(allotmentNights.contractId, contract.id),
              gte(allotmentNights.night, q.checkIn),
              lt(allotmentNights.night, q.checkOut),
            ),
          )
      : [];
    const rates = await loadRates(tx, {
      propertyId: property.id,
      checkIn: q.checkIn,
      checkOut: q.checkOut,
    });

    const options: AvailabilityOption[] = [];
    for (const rt of rts) {
      for (const plan of plans) {
        const data = stayNightData({
          roomTypeId: rt.id,
          basePlanId: plan.parentRatePlanId ?? plan.id,
          contractId: contract?.id ?? null,
          checkIn: q.checkIn,
          checkOut: q.checkOut,
          inventory,
          allotments,
          rates,
        });
        const quote = quoteStay({
          checkIn: q.checkIn,
          checkOut: q.checkOut,
          rooms: q.rooms,
          ...data,
          plan,
          contract: contract
            ? {
                discountBps: contract.discountBps,
                markupBps: settings?.markupBps ?? 0,
                allowsFreeSale: contract.allowsFreeSale,
              }
            : null,
        });
        const priced = quote.nights.every((n) => n.price !== undefined);
        const total = (pick: 'price' | 'net' | 'sell') =>
          money(quote.nights.reduce((a, n) => a + (n[pick] ?? 0), 0) * q.rooms, property.currency);
        options.push({
          roomTypeId: rt.id,
          roomTypeName: rt.name,
          ratePlanId: plan.id,
          ratePlanCode: plan.code,
          cancellationPolicy: plan.cancellationPolicy as CancellationPolicyCode,
          bookable: quote.bookable,
          reasons: quote.reasons,
          roomsLeft: quote.roomsLeft,
          nights: quote.nights.map((n) => ({
            night: n.night,
            ...(n.price !== undefined ? { price: money(n.price, property.currency) } : {}),
            ...(n.net !== undefined ? { net: money(n.net, property.currency) } : {}),
            ...(n.sell !== undefined ? { sell: money(n.sell, property.currency) } : {}),
            ...(n.margin !== undefined ? { margin: money(n.margin, property.currency) } : {}),
          })),
          ...(priced
            ? {
                priceTotal: total('price'),
                ...(contract
                  ? {
                      netTotal: total('net'),
                      sellTotal: total('sell'),
                      marginTotal: money(
                        total('sell').amountMinor - total('net').amountMinor,
                        property.currency,
                      ),
                    }
                  : {}),
              }
            : {}),
        });
      }
    }
    return { options };
  }
}
