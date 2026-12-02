import { Injectable } from '@nestjs/common';
import {
  addDays,
  nightsBetween,
  type AllotmentGrid,
  type AllotmentSetRequest,
  type Contract,
} from '@repo/contracts';
import { AppError, enqueueOutbox, type Tx } from '@repo/server-kit';
import { and, eq, gte, lte, sql } from 'drizzle-orm';
import type { Actor } from '../common/actor.js';
import {
  allotmentNights,
  contracts,
  organizations,
  properties,
  roomNights,
  roomTypes,
} from '../db/schema.js';
import { lockInventory } from '../bookings/inventory.js';

@Injectable()
export class ContractsService {
  /** Hotel: its contracts with the agency name. Agency: its own contracts with the property name. */
  async list(tx: Tx, actor: Actor): Promise<Contract[]> {
    const hotel = actor.orgKind === 'hotel_group';
    const rows = await tx
      .select({
        c: contracts,
        agencyName: organizations.name,
        propertyName: properties.name,
      })
      .from(contracts)
      .innerJoin(properties, eq(properties.id, contracts.propertyId))
      .innerJoin(
        organizations,
        eq(organizations.id, hotel ? contracts.agencyOrgId : contracts.orgId),
      )
      .where(eq(hotel ? contracts.orgId : contracts.agencyOrgId, actor.orgId))
      .orderBy(properties.createdAt, properties.code, organizations.name);
    return rows.map(({ c, agencyName, propertyName }) => ({
      id: c.id,
      hotelOrgId: c.orgId,
      agencyOrgId: c.agencyOrgId,
      ...(hotel ? { agencyName } : { propertyName }),
      propertyId: c.propertyId,
      discountBps: c.discountBps,
      allowsFreeSale: c.allowsFreeSale,
      releaseDays: c.releaseDays,
      createdAt: c.createdAt.toISOString(),
    }));
  }

  async grid(tx: Tx, contractId: string, from: string, to: string): Promise<AllotmentGrid> {
    const [c] = await tx
      .select({ id: contracts.id })
      .from(contracts)
      .where(eq(contracts.id, contractId));
    if (!c) throw new AppError('NOT_FOUND', { detail: 'Contract not found' });
    const rows = await tx
      .select()
      .from(allotmentNights)
      .where(
        and(
          eq(allotmentNights.contractId, contractId),
          gte(allotmentNights.night, from),
          lte(allotmentNights.night, to),
        ),
      )
      .orderBy(allotmentNights.roomTypeId, allotmentNights.night);
    return {
      rows: rows.map((r) => ({
        roomTypeId: r.roomTypeId,
        night: r.night,
        allotted: r.allotted,
        sold: r.sold,
        held: r.held,
        released: r.releasedAt !== null,
      })),
    };
  }

  /**
   * Sets the allotment of one room type over a range. The carve-out comes out of free capacity (NO_AVAILABILITY if it
   * does not fit) and never goes below what is already sold or held (CAPACITY_BELOW_USAGE). Lock order: room_nights,
   * then allotment_nights.
   */
  async set(
    tx: Tx,
    actor: Actor,
    contractId: string,
    req: AllotmentSetRequest,
  ): Promise<AllotmentGrid> {
    const [contract] = await tx
      .select()
      .from(contracts)
      .where(and(eq(contracts.id, contractId), eq(contracts.orgId, actor.orgId)));
    if (!contract) throw new AppError('NOT_FOUND', { detail: 'Contract not found' });
    const [rt] = await tx
      .select({ id: roomTypes.id })
      .from(roomTypes)
      .where(and(eq(roomTypes.id, req.roomTypeId), eq(roomTypes.propertyId, contract.propertyId)));
    if (!rt) throw new AppError('NOT_FOUND', { detail: 'Room type not found' });

    const nights = Array.from({ length: nightsBetween(req.from, req.to) + 1 }, (_, i) =>
      addDays(req.from, i),
    );
    const locked = await lockInventory(
      tx,
      nights.map((night) => ({ roomTypeId: rt.id, contractId, night })),
    );
    const room = new Map(locked.nights.map((r) => [r.night, r]));
    const current = new Map(locked.allotments.map((r) => [r.night, r]));
    for (const night of nights) {
      const r = room.get(night);
      if (!r)
        throw new AppError('NO_AVAILABILITY', {
          detail: `${night}: no inventory for this room type`,
        });
      const a = current.get(night);
      if (req.rooms < (a ? a.sold + a.held : 0))
        throw new AppError('CAPACITY_BELOW_USAGE', {
          detail: `${night}: ${a ? a.sold + a.held : 0} rooms already used`,
        });
      const diff = req.rooms - (a?.allotted ?? 0);
      if (r.allotted + diff + r.freeSold + r.freeHeld > r.total)
        throw new AppError('NO_AVAILABILITY', {
          detail: `${night}: not enough free rooms to carve out`,
        });
    }
    for (const night of nights) {
      const diff = req.rooms - (current.get(night)?.allotted ?? 0);
      await tx
        .insert(allotmentNights)
        .values({
          orgId: contract.orgId,
          agencyOrgId: contract.agencyOrgId,
          contractId,
          roomTypeId: rt.id,
          night,
          allotted: req.rooms,
        })
        .onConflictDoUpdate({
          target: [allotmentNights.contractId, allotmentNights.roomTypeId, allotmentNights.night],
          set: { allotted: req.rooms },
        });
      if (diff !== 0)
        await tx
          .update(roomNights)
          .set({ allotted: sql`${roomNights.allotted} + ${diff}`, updatedAt: new Date() })
          .where(and(eq(roomNights.roomTypeId, rt.id), eq(roomNights.night, night)));
    }
    await enqueueOutbox(tx, {
      orgId: contract.orgId,
      type: 'ari.updated',
      aggregateType: 'property',
      aggregateId: contract.propertyId,
      payload: {
        propertyId: contract.propertyId,
        roomTypeId: rt.id,
        from: req.from,
        to: req.to,
        fields: ['allotment'],
        reason: 'allotment',
      },
    });
    return this.grid(tx, contractId, req.from, req.to);
  }
}
