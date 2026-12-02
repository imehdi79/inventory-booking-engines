import { randomUUID } from 'node:crypto';
import { Inject, Injectable, type OnModuleDestroy } from '@nestjs/common';
import type { InventoryRaceRequest, RaceResult } from '@repo/contracts';
import { APP_CONFIG, AppError, createPool, withRetry, type Db } from '@repo/server-kit';
import { getRequestContext, runInTenantTx } from '@repo/tenancy';
import { asc, eq } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import type { Pool } from 'pg';
import type { AppConfig } from '../config.js';
import { items, stockBalances, warehouses } from '../db/schema.js';
import { AdjustmentsService } from '../adjustments/adjustments.service.js';
import { StockService } from '../stock/stock.service.js';

/**
 * Race demo (CONTRACT 4.7): N concurrent 1-unit issues against a sandbox item holding `units`. Each attempt
 * is a real `StockService.issue` in its own transaction on a dedicated pool, so a race can't starve requests.
 */
@Injectable()
export class RaceService implements OnModuleDestroy {
  private pool: Pool | undefined;
  private db: Db | undefined;

  constructor(
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly stock: StockService,
    private readonly adjustments: AdjustmentsService,
  ) {}

  async onModuleDestroy(): Promise<void> {
    await this.pool?.end();
  }

  private raceDb(): Db {
    if (!this.db) {
      this.pool = createPool(this.config.DATABASE_URL, {
        max: 20,
        applicationName: 'inventory-race',
      });
      this.db = drizzle(this.pool);
    }
    return this.db;
  }

  async run(req: InventoryRaceRequest): Promise<RaceResult> {
    if (!this.config.DEMO_MODE) throw new AppError('NOT_FOUND');
    const ctx = getRequestContext();
    const actor = { orgId: ctx.orgId, userId: ctx.userId };
    const db = this.raceDb();

    // 1. Setup commits first, so every attempt sees the stock.
    const { itemId, warehouseId } = await runInTenantTx(db, actor, async (tx) => {
      const [wh] = await tx
        .select({ id: warehouses.id })
        .from(warehouses)
        .orderBy(asc(warehouses.code))
        .limit(1);
      if (!wh) throw new AppError('NOT_FOUND', { detail: 'No warehouse to race in' });
      const [item] = await tx
        .insert(items)
        .values({
          orgId: actor.orgId,
          sku: `RACE-${randomUUID().slice(0, 8)}`,
          name: 'Race demo item',
          unit: 'each',
          lotTracked: false,
          sandbox: true,
        })
        .returning({ id: items.id });
      if (!item) throw new Error('sandbox item insert returned no row');
      await this.stock.receive(tx, actor, {
        itemId: item.id,
        warehouseId: wh.id,
        qty: req.units,
        unitCostMinor: 100,
      });
      return { itemId: item.id, warehouseId: wh.id };
    });

    try {
      // 2. The race: all attempts start together, each on its own pooled connection.
      const attempts = await Promise.all(
        Array.from({ length: req.attempts }, async (_, i) => {
          const started = performance.now();
          try {
            await withRetry(() =>
              runInTenantTx(db, actor, (tx) =>
                this.stock.issue(tx, actor, {
                  itemId,
                  warehouseId,
                  qty: 1,
                  reference: 'race demo',
                }),
              ),
            );
            return { n: i + 1, ok: true, latencyMs: Math.round(performance.now() - started) };
          } catch (err) {
            const code = err instanceof AppError ? err.code : 'INTERNAL';
            return {
              n: i + 1,
              ok: false,
              code,
              latencyMs: Math.round(performance.now() - started),
            };
          }
        }),
      );
      return {
        attempts,
        succeeded: attempts.filter((a) => a.ok).length,
        expected: Math.min(req.attempts, req.units),
      };
    } finally {
      // 3. Cleanup last: zero what is left (a posted sandbox adjustment); the item stays hidden.
      await runInTenantTx(db, actor, async (tx) => {
        const [bal] = await tx
          .select({ onHand: stockBalances.onHand })
          .from(stockBalances)
          .where(eq(stockBalances.itemId, itemId));
        if (bal && bal.onHand > 0)
          await this.adjustments.request(
            tx,
            actor,
            { itemId, warehouseId, qty: -bal.onHand, reason: 'race demo clean-up' },
            { forcePost: true },
          );
      });
    }
  }
}
