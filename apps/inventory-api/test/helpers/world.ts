import { randomUUID } from 'node:crypto';
import type { Tx } from '@repo/server-kit';
import { runInTenantTx } from '@repo/tenancy';
import { AdjustmentsService } from '../../src/adjustments/adjustments.service.js';
import { companySettings, items, organizations, warehouses } from '../../src/db/schema.js';
import { IntegrityService } from '../../src/integrity/integrity.service.js';
import { ReservationsService } from '../../src/reservations/reservations.service.js';
import { StockLedger, type Actor } from '../../src/stock/stock-ledger.js';
import { StockService } from '../../src/stock/stock.service.js';
import { TransfersService } from '../../src/transfers/transfers.service.js';
import { ValuationService } from '../../src/valuation/valuation.service.js';
import type { TestDb } from './db.js';

const ledger = new StockLedger();
export const services = {
  ledger,
  stock: new StockService(ledger),
  reservations: new ReservationsService(ledger),
  transfers: new TransfersService(ledger),
  adjustments: new AdjustmentsService(ledger),
  integrity: new IntegrityService(),
  valuation: new ValuationService(ledger),
};

export interface World {
  db: TestDb;
  orgId: string;
  whA: string;
  whB: string;
  /** Not lot-tracked. */
  plain: string;
  /** Lot-tracked. */
  lotted: string;
  actor(name?: string): Actor;
  /** Runs `fn` in its own tenant transaction as `actor` on the app_rw pool (RLS applies). */
  tx<T>(actor: Actor, fn: (tx: Tx) => Promise<T>): Promise<T>;
}

/** One company with two warehouses and two items (one lot-tracked), created as app_owner. */
export async function createWorld(db: TestDb): Promise<World> {
  const orgId = randomUUID();
  const whA = randomUUID();
  const whB = randomUUID();
  const plain = randomUUID();
  const lotted = randomUUID();
  await db.ownerDb.insert(organizations).values({ id: orgId, name: 'Test Co', kind: 'company' });
  await db.ownerDb.insert(companySettings).values({ orgId });
  await db.ownerDb.insert(warehouses).values([
    { id: whA, orgId, code: 'A', name: 'Warehouse A' },
    { id: whB, orgId, code: 'B', name: 'Warehouse B' },
  ]);
  await db.ownerDb.insert(items).values([
    { id: plain, orgId, sku: 'PLAIN', name: 'Plain item', unit: 'each', lotTracked: false },
    { id: lotted, orgId, sku: 'LOTTED', name: 'Lot item', unit: 'each', lotTracked: true },
  ]);
  return {
    db,
    orgId,
    whA,
    whB,
    plain,
    lotted,
    actor: () => ({ orgId, userId: randomUUID() }),
    tx: (actor, fn) => runInTenantTx(db.rwDb, actor, fn),
  };
}

export const addDaysIso = (n: number): string =>
  new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);

export async function integrityMismatches(w: World, actor: Actor) {
  return (await w.tx(actor, (tx) => services.integrity.check(tx))).mismatches;
}
