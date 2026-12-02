import { randomBytes } from 'node:crypto';
import { Inject, Injectable, type OnModuleDestroy } from '@nestjs/common';
import {
  addDays,
  localDate,
  type BookingRaceRequest,
  type RaceAttempt,
  type RaceResult,
} from '@repo/contracts';
import { AppError, APP_CONFIG, createPool, withRetry, type Db } from '@repo/server-kit';
import { runInTenantTx } from '@repo/tenancy';
import { and, asc, eq } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import type { Pool } from 'pg';
import { CLOCK, type Actor, type Clock } from '../common/actor.js';
import { BookingService } from '../bookings/booking.service.js';
import type { BookingConfig } from '../config.js';
import {
  contracts,
  properties,
  ratePlanNights,
  ratePlans,
  roomNights,
  roomTypes,
} from '../db/schema.js';
import { ORG, USER } from '../seed/ids.js';

/**
 * "50 holds for the last 5 rooms" (CONTRACT 5.8). Runs outside any request transaction: setup and cleanup in the hotel
 * group context, every attempt through the real `BookingService.hold` in its own transaction on a dedicated pool.
 */
@Injectable()
export class RaceService implements OnModuleDestroy {
  private readonly pool: Pool;
  private readonly db: Db;

  constructor(
    @Inject(APP_CONFIG) private readonly cfg: BookingConfig,
    @Inject(CLOCK) private readonly clock: Clock,
    private readonly bookings: BookingService,
  ) {
    this.pool = createPool(cfg.DATABASE_URL, { max: 20, applicationName: 'booking-race' });
    this.db = drizzle(this.pool);
  }

  async onModuleDestroy(): Promise<void> {
    await this.pool.end();
  }

  async race(caller: Actor, req: BookingRaceRequest): Promise<RaceResult> {
    if (!this.cfg.DEMO_MODE) throw new AppError('NOT_FOUND');
    const agency = caller.orgKind === 'agency';
    const [target] = await runInTenantTx(this.db, caller, (tx) =>
      agency
        ? tx
            .select()
            .from(properties)
            .where(eq(properties.sandbox, false))
            .orderBy(asc(properties.createdAt), asc(properties.code))
            .limit(1)
        : tx
            .select({ id: properties.id, orgId: properties.orgId, timeZone: properties.timeZone })
            .from(properties)
            .innerJoin(contracts, eq(contracts.propertyId, properties.id))
            .where(and(eq(properties.sandbox, false), eq(contracts.agencyOrgId, ORG.wanderlark)))
            .orderBy(asc(properties.createdAt), asc(properties.code))
            .limit(1),
    );
    if (!target) throw new AppError('NOT_FOUND', { detail: 'No property to race on' });
    const booker: Actor = agency
      ? caller
      : { orgId: ORG.wanderlark, userId: USER.theo, orgKind: 'agency', roles: ['agency_manager'] };
    const hotelCtx = { orgId: target.orgId, userId: caller.userId };
    const hotelActor: Actor = { ...hotelCtx, orgKind: 'hotel_group', roles: ['hotel_admin'] };
    const night = addDays(localDate(target.timeZone, this.clock.now()), 60);

    const setup = await runInTenantTx(this.db, hotelCtx, async (tx) => {
      const [bar] = await tx
        .select()
        .from(ratePlans)
        .where(and(eq(ratePlans.propertyId, target.id), eq(ratePlans.code, 'BAR')));
      if (!bar) throw new AppError('NOT_FOUND', { detail: 'No BAR rate plan' });
      const [rt] = await tx
        .insert(roomTypes)
        .values({
          orgId: target.orgId,
          propertyId: target.id,
          code: `RACE-${randomBytes(3).toString('hex').toUpperCase()}`,
          name: 'Race sandbox',
          maxOccupancy: 2,
          sandbox: true,
        })
        .returning();
      if (!rt) throw new AppError('INTERNAL');
      await tx
        .insert(roomNights)
        .values({
          orgId: target.orgId,
          propertyId: target.id,
          roomTypeId: rt.id,
          night,
          total: req.rooms,
        });
      await tx.insert(ratePlanNights).values({
        orgId: target.orgId,
        propertyId: target.id,
        ratePlanId: bar.id,
        roomTypeId: rt.id,
        night,
        priceMinor: 10000,
      });
      return { roomTypeId: rt.id, ratePlanId: bar.id };
    });

    const results = await Promise.all(
      Array.from(
        { length: req.attempts },
        async (_, i): Promise<RaceAttempt & { bookingId?: string }> => {
          const started = performance.now();
          try {
            const b = await withRetry(() =>
              runInTenantTx(this.db, booker, (tx) =>
                this.bookings.hold(tx, booker, {
                  propertyId: target.id,
                  roomTypeId: setup.roomTypeId,
                  ratePlanId: setup.ratePlanId,
                  checkIn: night,
                  checkOut: addDays(night, 1),
                  rooms: 1,
                  guestName: `Race guest ${i + 1}`,
                }),
              ),
            );
            return {
              n: i + 1,
              ok: true,
              latencyMs: Math.round(performance.now() - started),
              bookingId: b.id,
            };
          } catch (err) {
            const code = err instanceof AppError ? err.code : 'INTERNAL';
            return {
              n: i + 1,
              ok: false,
              code,
              latencyMs: Math.round(performance.now() - started),
            };
          }
        },
      ),
    );

    // Cleanup: cancel every successful hold (legal held -> cancelled); the room type stays, hidden (A-17).
    await runInTenantTx(this.db, hotelCtx, async (tx) => {
      for (const r of results)
        if (r.bookingId) await this.bookings.cancel(tx, hotelActor, r.bookingId);
    });
    return {
      attempts: results.map(({ bookingId: _b, ...a }) => a),
      succeeded: results.filter((r) => r.ok).length,
      expected: Math.min(req.attempts, req.rooms),
    };
  }
}
