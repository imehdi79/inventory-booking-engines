import { Injectable } from '@nestjs/common';
import {
  addDays,
  nightsBetween,
  type AriGrid,
  type AriQuery,
  type AriUpdateRequest,
  type AriUpdateResult,
  type CancellationPolicyCode,
} from '@repo/contracts';
import { AppError, enqueueOutbox, type Tx } from '@repo/server-kit';
import { and, eq, gte, inArray, lte } from 'drizzle-orm';
import { money, type Actor } from '../common/actor.js';
import { properties, ratePlanNights, ratePlans, roomNights, roomTypes } from '../db/schema.js';
import { lockInventory } from '../bookings/inventory.js';

/** ISO weekday: Monday 1 ... Sunday 7. */
export const isoWeekday = (date: string): number => new Date(`${date}T00:00:00Z`).getUTCDay() || 7;

@Injectable()
export class AriService {
  async grid(tx: Tx, q: AriQuery): Promise<AriGrid> {
    const [property] = await tx.select().from(properties).where(eq(properties.id, q.propertyId));
    if (!property) throw new AppError('NOT_FOUND', { detail: 'Property not found' });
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
    const nights = await tx
      .select()
      .from(roomNights)
      .where(
        and(
          eq(roomNights.propertyId, property.id),
          gte(roomNights.night, q.from),
          lte(roomNights.night, q.to),
        ),
      )
      .orderBy(roomNights.roomTypeId, roomNights.night);
    const rates = await tx
      .select()
      .from(ratePlanNights)
      .where(
        and(
          eq(ratePlanNights.propertyId, property.id),
          gte(ratePlanNights.night, q.from),
          lte(ratePlanNights.night, q.to),
        ),
      );
    const rate = new Map(rates.map((r) => [`${r.ratePlanId}|${r.roomTypeId}|${r.night}`, r]));
    const visible = new Set(rts.map((r) => r.id));
    const base = plans.filter((p) => p.parentRatePlanId === null);
    const cells = nights
      .filter((n) => visible.has(n.roomTypeId))
      .flatMap((n) =>
        base.map((p) => {
          const r = rate.get(`${p.id}|${n.roomTypeId}|${n.night}`);
          return {
            roomTypeId: n.roomTypeId,
            ratePlanId: p.id,
            night: n.night,
            total: n.total,
            allotted: n.allotted,
            freeSold: n.freeSold,
            freeHeld: n.freeHeld,
            stopSell: n.stopSell,
            ...(r ? { price: money(r.priceMinor, property.currency) } : {}),
            minLos: r?.minLos ?? 1,
            cta: r?.cta ?? false,
            ctd: r?.ctd ?? false,
          };
        }),
      );
    return {
      roomTypes: rts.map((r) => ({
        id: r.id,
        propertyId: r.propertyId,
        code: r.code,
        name: r.name,
        maxOccupancy: r.maxOccupancy,
      })),
      ratePlans: plans.map((r) => ({
        id: r.id,
        propertyId: r.propertyId,
        code: r.code,
        name: r.name,
        cancellationPolicy: r.cancellationPolicy as CancellationPolicyCode,
        parentRatePlanId: r.parentRatePlanId,
        derivedAdjustmentBps: r.derivedAdjustmentBps,
      })),
      cells,
    };
  }

  /** Capacity, stop-sell, price and restrictions for a date range (optionally by weekday). One event per call. */
  async update(tx: Tx, actor: Actor, req: AriUpdateRequest): Promise<AriUpdateResult> {
    const [property] = await tx
      .select()
      .from(properties)
      .where(and(eq(properties.id, req.propertyId), eq(properties.orgId, actor.orgId)));
    const [roomType] = await tx
      .select()
      .from(roomTypes)
      .where(and(eq(roomTypes.id, req.roomTypeId), eq(roomTypes.propertyId, req.propertyId)));
    if (!property || !roomType)
      throw new AppError('NOT_FOUND', { detail: 'Property or room type not found' });
    const { set } = req;
    const wantsRate =
      set.priceMinor !== undefined ||
      set.minLos !== undefined ||
      set.cta !== undefined ||
      set.ctd !== undefined;
    let planId: string | null = null;
    if (req.ratePlanId) {
      const [plan] = await tx
        .select()
        .from(ratePlans)
        .where(and(eq(ratePlans.id, req.ratePlanId), eq(ratePlans.propertyId, req.propertyId)));
      if (!plan) throw new AppError('NOT_FOUND', { detail: 'Rate plan not found' });
      if (plan.parentRatePlanId !== null && wantsRate)
        throw new AppError('DERIVED_RATE_PLAN_READ_ONLY', {
          detail: 'A derived plan inherits price and restrictions from its parent',
        });
      planId = plan.id;
    }
    const nights = Array.from({ length: nightsBetween(req.from, req.to) + 1 }, (_, i) =>
      addDays(req.from, i),
    ).filter((n) => !req.weekdays || req.weekdays.includes(isoWeekday(n)));
    const changed = new Set<string>();

    if (set.total !== undefined || set.stopSell !== undefined) {
      const { nights: locked } = await lockInventory(
        tx,
        nights.map((night) => ({ roomTypeId: roomType.id, contractId: roomType.id, night })),
        { allotments: 'none' },
      );
      const existing = new Map(locked.map((r) => [r.night, r]));
      for (const r of locked) {
        if (set.total !== undefined && set.total < r.allotted + r.freeSold + r.freeHeld)
          throw new AppError('CAPACITY_BELOW_USAGE', {
            detail: `${r.night}: ${r.allotted + r.freeSold + r.freeHeld} rooms are already allotted, held or sold`,
          });
      }
      const patch = {
        ...(set.total !== undefined ? { total: set.total } : {}),
        ...(set.stopSell !== undefined ? { stopSell: set.stopSell } : {}),
        updatedAt: new Date(),
      };
      const have = [...existing.keys()];
      if (have.length > 0) {
        await tx
          .update(roomNights)
          .set(patch)
          .where(and(eq(roomNights.roomTypeId, roomType.id), inArray(roomNights.night, have)));
        have.forEach((n) => changed.add(n));
      }
      const missing = nights.filter((n) => !existing.has(n));
      if (set.total !== undefined && missing.length > 0) {
        await tx
          .insert(roomNights)
          .values(
            missing.map((night) => ({
              orgId: property.orgId,
              propertyId: property.id,
              roomTypeId: roomType.id,
              night,
              total: set.total as number,
              stopSell: set.stopSell ?? false,
            })),
          )
          // A concurrent update may have created the night since the lock query; apply ours on top (CHECKs still guard usage).
          .onConflictDoUpdate({ target: [roomNights.roomTypeId, roomNights.night], set: patch });
        missing.forEach((n) => changed.add(n));
      }
    }

    if (wantsRate && planId) {
      const rows = await tx
        .select()
        .from(ratePlanNights)
        .where(
          and(
            eq(ratePlanNights.ratePlanId, planId),
            eq(ratePlanNights.roomTypeId, roomType.id),
            inArray(ratePlanNights.night, nights),
          ),
        );
      const have = rows.map((r) => r.night);
      const patch = {
        ...(set.priceMinor !== undefined ? { priceMinor: set.priceMinor } : {}),
        ...(set.minLos !== undefined ? { minLos: set.minLos } : {}),
        ...(set.cta !== undefined ? { cta: set.cta } : {}),
        ...(set.ctd !== undefined ? { ctd: set.ctd } : {}),
      };
      if (have.length > 0) {
        await tx
          .update(ratePlanNights)
          .set(patch)
          .where(
            and(
              eq(ratePlanNights.ratePlanId, planId),
              eq(ratePlanNights.roomTypeId, roomType.id),
              inArray(ratePlanNights.night, have),
            ),
          );
        have.forEach((n) => changed.add(n));
      }
      // A night without a rate row can only be created together with a price.
      const missing = nights.filter((n) => !have.includes(n));
      if (set.priceMinor !== undefined && missing.length > 0) {
        await tx
          .insert(ratePlanNights)
          .values(
            missing.map((night) => ({
              orgId: property.orgId,
              propertyId: property.id,
              ratePlanId: planId,
              roomTypeId: roomType.id,
              night,
              priceMinor: set.priceMinor as number,
              minLos: set.minLos ?? 1,
              cta: set.cta ?? false,
              ctd: set.ctd ?? false,
            })),
          )
          .onConflictDoUpdate({
            target: [ratePlanNights.ratePlanId, ratePlanNights.roomTypeId, ratePlanNights.night],
            set: patch,
          });
        missing.forEach((n) => changed.add(n));
      }
    }

    await enqueueOutbox(tx, {
      orgId: property.orgId,
      type: 'ari.updated',
      aggregateType: 'property',
      aggregateId: property.id,
      payload: {
        propertyId: property.id,
        roomTypeId: roomType.id,
        ...(planId ? { ratePlanId: planId } : {}),
        from: req.from,
        to: req.to,
        ...(req.weekdays ? { weekdays: req.weekdays } : {}),
        fields: Object.keys(set).filter((k) => set[k as keyof typeof set] !== undefined),
        reason: 'manual',
      },
    });
    return { nightsChanged: changed.size };
  }
}
