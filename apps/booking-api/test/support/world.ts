import { randomUUID } from 'node:crypto';
import { addDays } from '@repo/contracts';
import { createPool } from '@repo/server-kit';
import { runInTenantTx } from '@repo/tenancy';
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import type { Pool } from 'pg';
import { BookingService } from '../../src/bookings/booking.service.js';
import { BookingQueries } from '../../src/bookings/booking.queries.js';
import type { Actor, Clock } from '../../src/common/actor.js';
import {
  agencySettings,
  allotmentNights,
  contracts,
  organizations,
  properties,
  ratePlanNights,
  ratePlans,
  roomNights,
  roomTypes,
} from '../../src/db/schema.js';
import { AllotmentReleaseJob } from '../../src/jobs/allotment-release.job.js';
import { Sweeper } from '../../src/jobs/sweeper.js';
import { PaymentProvider } from '../../src/payments/payment-provider.js';
import type { TestDb } from './db.js';

export const BASE = '2030-03-01';
/** The fixed "now" of the tests: noon UTC, 28 days before BASE. */
export const T0 = new Date('2030-02-01T12:00:00Z');
export const night = (i: number): string => addDays(BASE, i);

export class TestClock implements Clock {
  constructor(public t: Date = new Date(T0)) {}
  now(): Date {
    return new Date(this.t);
  }
  advanceSeconds(s: number): void {
    this.t = new Date(this.t.getTime() + s * 1000);
  }
  set(iso: string): void {
    this.t = new Date(iso);
  }
}

export interface WorldOptions {
  /** Rooms of the STD room type. */
  total?: number;
  /** Allotment per night for agency X (0 = none). */
  allot?: number;
  nights?: number;
  releaseDays?: number;
}

export const actor = (orgId: string, orgKind: Actor['orgKind'], role: string): Actor => ({
  orgId,
  userId: randomUUID(),
  orgKind,
  roles: [role],
});

/**
 * Two hotel groups, three agencies, one property each for the hotels (Lisbon), one STD room type,
 * BAR + NONREF plans, X has an allotment contract, Y free sale only, Z no contract. All through app_owner.
 */
export async function buildWorld(db: TestDb, o: WorldOptions = {}) {
  const total = o.total ?? 10;
  const allot = o.allot ?? 0;
  const nights = o.nights ?? 20;
  const owner = createPool(db.ownerUrl, { max: 2 });
  const d = drizzle(owner);
  const ids = {
    hotelA: randomUUID(),
    hotelB: randomUUID(),
    agencyX: randomUUID(),
    agencyY: randomUUID(),
    agencyZ: randomUUID(),
    property: randomUUID(),
    propertyB: randomUUID(),
    roomType: randomUUID(),
    roomTypeB: randomUUID(),
    bar: randomUUID(),
    nonref: randomUUID(),
    barB: randomUUID(),
    contractX: randomUUID(),
    contractY: randomUUID(),
  };
  await d.insert(organizations).values([
    { id: ids.hotelA, name: 'Hotel A', kind: 'hotel_group' },
    { id: ids.hotelB, name: 'Hotel B', kind: 'hotel_group' },
    { id: ids.agencyX, name: 'Agency X', kind: 'agency' },
    { id: ids.agencyY, name: 'Agency Y', kind: 'agency' },
    { id: ids.agencyZ, name: 'Agency Z', kind: 'agency' },
  ]);
  await d.insert(agencySettings).values([
    { orgId: ids.agencyX, markupBps: 1000 },
    { orgId: ids.agencyY, markupBps: 2000 },
    { orgId: ids.agencyZ, markupBps: 0 },
  ]);
  await d.insert(properties).values([
    {
      id: ids.property,
      orgId: ids.hotelA,
      code: 'P1',
      name: 'Property One',
      timeZone: 'Europe/Lisbon',
      currency: 'EUR',
    },
    {
      id: ids.propertyB,
      orgId: ids.hotelB,
      code: 'PB',
      name: 'Property B',
      timeZone: 'Europe/Berlin',
      currency: 'EUR',
    },
  ]);
  await d.insert(roomTypes).values([
    {
      id: ids.roomType,
      orgId: ids.hotelA,
      propertyId: ids.property,
      code: 'STD',
      name: 'Standard',
      maxOccupancy: 2,
    },
    {
      id: ids.roomTypeB,
      orgId: ids.hotelB,
      propertyId: ids.propertyB,
      code: 'STD',
      name: 'Standard',
      maxOccupancy: 2,
    },
  ]);
  await d.insert(ratePlans).values([
    {
      id: ids.bar,
      orgId: ids.hotelA,
      propertyId: ids.property,
      code: 'BAR',
      name: 'BAR',
      cancellationPolicy: 'FLEX_2D_FIRST_NIGHT',
    },
    {
      id: ids.nonref,
      orgId: ids.hotelA,
      propertyId: ids.property,
      code: 'NONREF',
      name: 'Non-ref',
      cancellationPolicy: 'NON_REFUNDABLE',
      parentRatePlanId: ids.bar,
      derivedAdjustmentBps: -1000,
    },
    {
      id: ids.barB,
      orgId: ids.hotelB,
      propertyId: ids.propertyB,
      code: 'BAR',
      name: 'BAR',
      cancellationPolicy: 'FLEX_2D_FIRST_NIGHT',
    },
  ]);
  await d.insert(contracts).values([
    {
      id: ids.contractX,
      orgId: ids.hotelA,
      agencyOrgId: ids.agencyX,
      propertyId: ids.property,
      discountBps: 1000,
      allowsFreeSale: true,
      releaseDays: o.releaseDays ?? 7,
    },
    {
      id: ids.contractY,
      orgId: ids.hotelA,
      agencyOrgId: ids.agencyY,
      propertyId: ids.property,
      discountBps: 500,
      allowsFreeSale: true,
      releaseDays: 0,
    },
  ]);
  const days = Array.from({ length: nights }, (_, i) => night(i));
  await d
    .insert(roomNights)
    .values(
      days.map((n) => ({
        orgId: ids.hotelA,
        propertyId: ids.property,
        roomTypeId: ids.roomType,
        night: n,
        total,
        allotted: allot,
      })),
    );
  await d
    .insert(roomNights)
    .values(
      days.map((n) => ({
        orgId: ids.hotelB,
        propertyId: ids.propertyB,
        roomTypeId: ids.roomTypeB,
        night: n,
        total: 5,
      })),
    );
  await d
    .insert(ratePlanNights)
    .values([
      ...days.map((n) => ({
        orgId: ids.hotelA,
        propertyId: ids.property,
        ratePlanId: ids.bar,
        roomTypeId: ids.roomType,
        night: n,
        priceMinor: 10000,
      })),
      ...days.map((n) => ({
        orgId: ids.hotelB,
        propertyId: ids.propertyB,
        ratePlanId: ids.barB,
        roomTypeId: ids.roomTypeB,
        night: n,
        priceMinor: 8000,
      })),
    ]);
  if (allot > 0)
    await d
      .insert(allotmentNights)
      .values(
        days.map((n) => ({
          orgId: ids.hotelA,
          agencyOrgId: ids.agencyX,
          contractId: ids.contractX,
          roomTypeId: ids.roomType,
          night: n,
          allotted: allot,
        })),
      );
  await owner.end();
  return {
    ids,
    hotel: actor(ids.hotelA, 'hotel_group', 'hotel_admin'),
    hotelB: actor(ids.hotelB, 'hotel_group', 'hotel_admin'),
    x: actor(ids.agencyX, 'agency', 'agency_manager'),
    y: actor(ids.agencyY, 'agency', 'agency_manager'),
    z: actor(ids.agencyZ, 'agency', 'agency_manager'),
  };
}
export type World = Awaited<ReturnType<typeof buildWorld>>;

/** The real services wired by hand on separate pools (rw for requests, jobs for the background jobs). */
export class Harness {
  readonly clock = new TestClock();
  readonly rw: Pool;
  readonly jobs: Pool;
  readonly psp: Pool;
  readonly owner: Pool;
  readonly rwDb: NodePgDatabase;
  readonly ownerDb: NodePgDatabase;
  readonly payments: PaymentProvider;
  readonly svc: BookingService;
  readonly queries = new BookingQueries();
  readonly sweeper: Sweeper;
  readonly release: AllotmentReleaseJob;

  constructor(
    readonly db: TestDb,
    ttlSeconds = 600,
  ) {
    this.rw = createPool(db.rwUrl, { max: 20, applicationName: 'test-rw' });
    this.jobs = createPool(db.jobsUrl, { max: 5, applicationName: 'test-jobs' });
    this.psp = createPool(db.rwUrl, { max: 5, applicationName: 'test-psp' });
    this.owner = createPool(db.ownerUrl, { max: 2, applicationName: 'test-owner' });
    this.rwDb = drizzle(this.rw);
    this.ownerDb = drizzle(this.owner);
    this.payments = new PaymentProvider(this.psp, 3000);
    this.svc = new BookingService(this.clock, this.payments, ttlSeconds);
    this.sweeper = new Sweeper(drizzle(this.jobs), this.clock);
    this.release = new AllotmentReleaseJob(drizzle(this.jobs), this.clock);
  }

  /** One request-like transaction as `who` on the app_rw pool. */
  run<T>(
    who: Actor,
    fn: (tx: Parameters<Parameters<NodePgDatabase['transaction']>[0]>[0]) => Promise<T>,
  ): Promise<T> {
    return runInTenantTx(this.rwDb, { orgId: who.orgId, userId: who.userId }, fn);
  }

  hold(
    who: Actor,
    w: World,
    o: { from?: number; nights?: number; rooms?: number; plan?: 'bar' | 'nonref' } = {},
  ) {
    const from = o.from ?? 0;
    return this.run(who, (tx) =>
      this.svc.hold(tx, who, {
        propertyId: w.ids.property,
        roomTypeId: w.ids.roomType,
        ratePlanId: o.plan === 'nonref' ? w.ids.nonref : w.ids.bar,
        checkIn: night(from),
        checkOut: night(from + (o.nights ?? 1)),
        rooms: o.rooms ?? 1,
        guestName: 'Guest',
      }),
    );
  }

  async close(): Promise<void> {
    await Promise.all([this.rw.end(), this.jobs.end(), this.psp.end(), this.owner.end()]);
  }
}
