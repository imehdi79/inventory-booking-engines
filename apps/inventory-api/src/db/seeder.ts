import { addDays } from '@repo/contracts';
import { createPool, type Db } from '@repo/server-kit';
import { hashPassword, runInTenantTx } from '@repo/tenancy';
import { sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { AdjustmentsService } from '../adjustments/adjustments.service.js';
import { minorToDecimal } from '../domain/decimal.js';
import { movingAverage } from '../domain/moving-average.js';
import { todayUtc } from '../domain/today.js';
import { ReservationsService } from '../reservations/reservations.service.js';
import { StockLedger, type Actor } from '../stock/stock-ledger.js';
import { StockService } from '../stock/stock.service.js';
import { TransfersService } from '../transfers/transfers.service.js';
import { uid } from './ids.js';
import {
  companySettings,
  items,
  lots,
  organizations,
  reorderPoints,
  roleAssignments,
  stockBalances,
  stockLotBalances,
  stockMovements,
  users,
  warehouses,
} from './schema.js';

export const DEMO_PASSWORD = 'demo-pass-2026';

const KESTREL = uid('org:kestrel');
const BRINDLEWOOD = uid('org:brindlewood');
export const SEED_IDS = {
  orgKestrel: KESTREL,
  orgBrindlewood: BRINDLEWOOD,
  whAms: uid('wh:AMS'),
  whRtm: uid('wh:RTM'),
  whLdn: uid('wh:LDN'),
  item: (sku: string) => uid(`item:${sku}`),
  user: (key: string) => uid(`user:${key}`),
};

interface SeedItem {
  sku: string;
  name: string;
  unit: string;
  cost: number;
  lot?: { code: string; days: number };
  ams: number;
  rtm: number;
}

// Quantities are sized for about 50 runs a day of every "Try this" step (CONTRACT section 10).
const KESTREL_ITEMS: SeedItem[] = [
  {
    sku: 'SAL-500',
    name: 'Saline solution 500 ml',
    unit: 'bottle',
    cost: 180,
    ams: 0,
    rtm: 150,
    lot: { code: 'L-LATE', days: 120 },
  },
  {
    sku: 'GLV-NIT-M',
    name: 'Nitrile gloves M, box of 100',
    unit: 'box',
    cost: 650,
    ams: 400,
    rtm: 200,
  },
  {
    sku: 'SAN-1L',
    name: 'Hand sanitiser 1 L',
    unit: 'bottle',
    cost: 420,
    ams: 300,
    rtm: 100,
    lot: { code: 'SAN-A', days: 200 },
  },
  {
    sku: 'COF-1KG',
    name: 'Coffee beans 1 kg',
    unit: 'bag',
    cost: 1850,
    ams: 2100,
    rtm: 150,
    lot: { code: 'COF-A', days: 90 },
  },
  {
    sku: 'OAT-1L',
    name: 'Oat drink 1 L',
    unit: 'carton',
    cost: 145,
    ams: 400,
    rtm: 200,
    lot: { code: 'OAT-A', days: 60 },
  },
  { sku: 'TAPE-50', name: 'Packing tape 50 m', unit: 'roll', cost: 210, ams: 300, rtm: 40 },
  { sku: 'WRAP-23', name: 'Pallet wrap 23 µm', unit: 'roll', cost: 1290, ams: 200, rtm: 120 },
  { sku: 'LBL-ROLL', name: 'Barcode labels, roll', unit: 'roll', cost: 380, ams: 500, rtm: 0 },
  { sku: 'CTN-M', name: 'Shipping carton M', unit: 'each', cost: 95, ams: 800, rtm: 300 },
  { sku: 'CTN-L', name: 'Shipping carton L', unit: 'each', cost: 140, ams: 600, rtm: 200 },
  { sku: 'PAP-THM', name: 'Thermal paper roll', unit: 'roll', cost: 160, ams: 400, rtm: 100 },
  {
    sku: 'VITC-60',
    name: 'Vitamin C tablets, 60',
    unit: 'bottle',
    cost: 330,
    ams: 300,
    rtm: 100,
    lot: { code: 'VIT-A', days: 300 },
  },
];

const USERS = [
  {
    key: 'ava',
    name: 'Ava Admin',
    email: 'ava@kestrel.example',
    org: KESTREL,
    role: 'admin',
    wh: null,
    can: 'Everything, incl. valuation and integrity.',
    cannot: "Can't approve her own large adjustments.",
  },
  {
    key: 'marco',
    name: 'Marco Manager',
    email: 'marco@kestrel.example',
    org: KESTREL,
    role: 'warehouse_manager',
    wh: SEED_IDS.whAms,
    can: "All stock ops in Amsterdam, approves others' adjustments.",
    cannot: 'Nothing in Rotterdam; no valuation.',
  },
  {
    key: 'rosa',
    name: 'Rosa Manager',
    email: 'rosa@kestrel.example',
    org: KESTREL,
    role: 'warehouse_manager',
    wh: SEED_IDS.whRtm,
    can: 'All stock ops in Rotterdam.',
    cannot: 'Nothing in Amsterdam; no valuation.',
  },
  {
    key: 'carl',
    name: 'Carl Clerk',
    email: 'carl@kestrel.example',
    org: KESTREL,
    role: 'clerk',
    wh: SEED_IDS.whAms,
    can: 'Receive, issue, transfer, request adjustments in Amsterdam.',
    cannot: "Never sees costs; can't approve.",
  },
  {
    key: 'sam',
    name: 'Sam Sales',
    email: 'sam@kestrel.example',
    org: KESTREL,
    role: 'sales',
    wh: null,
    can: 'Reserve, fulfil and release stock.',
    cannot: 'No costs; no other stock moves.',
  },
  {
    key: 'aude',
    name: 'Aude Auditor',
    email: 'aude@kestrel.example',
    org: KESTREL,
    role: 'auditor',
    wh: null,
    can: 'Reads everything incl. costs, ledger and integrity.',
    cannot: "Can't change anything.",
  },
  {
    key: 'bram',
    name: 'Bram Admin',
    email: 'bram@brindlewood.example',
    org: BRINDLEWOOD,
    role: 'admin',
    wh: null,
    can: 'Everything in Brindlewood.',
    cannot: 'Sees nothing of Kestrel.',
  },
] as const;

export interface SeedOptions {
  /** app_owner URL: organisations, users, roles and the one backdated receipt. */
  ownerUrl: string;
  /** app_rw URL: everything else goes through the real services. */
  rwUrl: string;
}

/** Seeds the demo data (CONTRACT 10.1). Returns false when the database already has organisations. */
export async function seedDatabase(opts: SeedOptions): Promise<boolean> {
  const ownerPool = createPool(opts.ownerUrl, { max: 2 });
  const rwPool = createPool(opts.rwUrl, { max: 4 });
  const owner = drizzle(ownerPool);
  const rw: Db = drizzle(rwPool);
  try {
    const existing = await owner.select({ id: organizations.id }).from(organizations).limit(1);
    if (existing.length > 0) return false;

    const today = todayUtc();
    await seedMasterData(owner);
    await seedExpiredLot(owner, today);

    const ledger = new StockLedger();
    const stock = new StockService(ledger);
    const reservations = new ReservationsService(ledger);
    const transfers = new TransfersService(ledger);
    const adjustments = new AdjustmentsService(ledger);
    const as = (org: string, key: string): Actor => ({ orgId: org, userId: SEED_IDS.user(key) });
    const inTx = <T>(
      actor: Actor,
      fn: (tx: Parameters<Parameters<Db['transaction']>[0]>[0]) => Promise<T>,
    ) => runInTenantTx(rw, actor, fn);

    const ava = as(KESTREL, 'ava');
    const receive = (
      actor: Actor,
      sku: string,
      warehouseId: string,
      qty: number,
      cost: number,
      lot?: { code: string; expiryDate: string },
    ) =>
      inTx(actor, (tx) =>
        stock.receive(tx, actor, {
          itemId: SEED_IDS.item(sku),
          warehouseId,
          qty,
          unitCostMinor: cost,
          ...(lot ? { lot } : {}),
        }),
      );

    for (const it of KESTREL_ITEMS) {
      const lot = it.lot
        ? { code: it.lot.code, expiryDate: addDays(today, it.lot.days) }
        : undefined;
      if (it.sku === 'SAL-500') {
        await receive(ava, it.sku, SEED_IDS.whAms, 1600, it.cost, {
          code: 'L-NEAR',
          expiryDate: addDays(today, 10),
        });
        await receive(ava, it.sku, SEED_IDS.whAms, 400, it.cost, lot);
      } else if (it.ams > 0) await receive(ava, it.sku, SEED_IDS.whAms, it.ams, it.cost, lot);
      if (it.rtm > 0) await receive(ava, it.sku, SEED_IDS.whRtm, it.rtm, it.cost, lot);
    }

    const bram = as(BRINDLEWOOD, 'bram');
    await receive(bram, 'BRW-100', SEED_IDS.whLdn, 120, 800);
    await receive(bram, 'BRW-200', SEED_IDS.whLdn, 60, 1500);

    const sam = as(KESTREL, 'sam');
    await inTx(sam, (tx) =>
      reservations.reserve(tx, sam, {
        itemId: SEED_IDS.item('GLV-NIT-M'),
        warehouseId: SEED_IDS.whAms,
        qty: 20,
        salesOrderRef: 'SO-1042',
      }),
    );
    const marco = as(KESTREL, 'marco');
    await inTx(marco, (tx) =>
      transfers.ship(tx, marco, {
        itemId: SEED_IDS.item('CTN-M'),
        fromWarehouseId: SEED_IDS.whAms,
        toWarehouseId: SEED_IDS.whRtm,
        qty: 50,
      }),
    );
    const rosa = as(KESTREL, 'rosa');
    await inTx(rosa, (tx) =>
      adjustments.request(tx, rosa, {
        itemId: SEED_IDS.item('WRAP-23'),
        warehouseId: SEED_IDS.whRtm,
        qty: -50,
        reason: 'Damaged pallet wrap, written off after inspection',
      }),
    );
    return true;
  } finally {
    await Promise.all([ownerPool.end(), rwPool.end()]);
  }
}

async function seedMasterData(owner: Db): Promise<void> {
  const passwordHash = await hashPassword(DEMO_PASSWORD);
  await owner.transaction(async (tx) => {
    await tx.insert(organizations).values([
      { id: KESTREL, name: 'Kestrel Supply Co.', kind: 'company' },
      { id: BRINDLEWOOD, name: 'Brindlewood Traders', kind: 'company' },
    ]);
    await tx.insert(companySettings).values([
      { orgId: KESTREL, currency: 'EUR', adjustmentThresholdMinor: 50000 },
      { orgId: BRINDLEWOOD, currency: 'EUR', adjustmentThresholdMinor: 50000 },
    ]);
    await tx.insert(users).values(
      USERS.map((u) => ({
        id: SEED_IDS.user(u.key),
        orgId: u.org,
        email: u.email,
        name: u.name,
        passwordHash,
        demoCan: u.can,
        demoCannot: u.cannot,
      })),
    );
    await tx.insert(roleAssignments).values(
      USERS.map((u) => ({
        orgId: u.org,
        userId: SEED_IDS.user(u.key),
        role: u.role,
        scopeType: u.wh ? 'warehouse' : null,
        scopeId: u.wh,
      })),
    );
    await tx.insert(warehouses).values([
      { id: SEED_IDS.whAms, orgId: KESTREL, code: 'AMS', name: 'Amsterdam DC' },
      { id: SEED_IDS.whRtm, orgId: KESTREL, code: 'RTM', name: 'Rotterdam Port' },
      { id: SEED_IDS.whLdn, orgId: BRINDLEWOOD, code: 'LDN', name: 'Leeds Depot' },
    ]);
    await tx.insert(items).values([
      ...KESTREL_ITEMS.map((i) => ({
        id: SEED_IDS.item(i.sku),
        orgId: KESTREL,
        sku: i.sku,
        name: i.name,
        unit: i.unit,
        lotTracked: i.lot !== undefined || i.sku === 'SAL-500',
      })),
      {
        id: SEED_IDS.item('BRW-100'),
        orgId: BRINDLEWOOD,
        sku: 'BRW-100',
        name: 'Pallet strap',
        unit: 'roll',
        lotTracked: false,
      },
      {
        id: SEED_IDS.item('BRW-200'),
        orgId: BRINDLEWOOD,
        sku: 'BRW-200',
        name: 'Hex bolts M8, box',
        unit: 'box',
        lotTracked: false,
      },
    ]);
    await tx.insert(reorderPoints).values(
      [
        ['TAPE-50', SEED_IDS.whRtm, 100],
        ['GLV-NIT-M', SEED_IDS.whAms, 50],
        ['CTN-M', SEED_IDS.whRtm, 100],
        ['PAP-THM', SEED_IDS.whAms, 100],
      ].map(([sku, wh, qty]) => ({
        orgId: KESTREL,
        itemId: SEED_IDS.item(String(sku)),
        warehouseId: String(wh),
        qty: Number(qty),
      })),
    );
  });
}

/**
 * A-26: the receipt service refuses expired lots, so `L-EXP` (SAL-500, AMS, expired 5 days ago, x40) is
 * written as app_owner in one transaction with exactly the rows the service would write: lot, receipt
 * movement at the seeded unit cost, moving average, both balance projections. INV-02 still holds.
 */
async function seedExpiredLot(owner: Db, today: string): Promise<void> {
  const item = SEED_IDS.item('SAL-500');
  const cost = 180;
  const qty = 40;
  const backdated = new Date(Date.now() - 40 * 86_400_000);
  const lotId = uid('lot:SAL-500:L-EXP');
  await owner.transaction(async (tx) => {
    await tx.insert(lots).values({
      id: lotId,
      orgId: KESTREL,
      itemId: item,
      code: 'L-EXP',
      expiryDate: addDays(today, -5),
      createdAt: backdated,
    });
    await tx.insert(stockMovements).values({
      orgId: KESTREL,
      itemId: item,
      warehouseId: SEED_IDS.whAms,
      lotId,
      type: 'receipt',
      qty,
      unitCost: minorToDecimal(cost),
      referenceType: 'receipt',
      note: 'Seeded backdated receipt (expired lot)',
      createdBy: SEED_IDS.user('ava'),
      createdAt: backdated,
    });
    await tx
      .insert(stockBalances)
      .values({ orgId: KESTREL, itemId: item, warehouseId: SEED_IDS.whAms, onHand: qty });
    await tx
      .insert(stockLotBalances)
      .values({ orgId: KESTREL, itemId: item, warehouseId: SEED_IDS.whAms, lotId, onHand: qty });
    await tx.execute(sql`
      update items set qty_on_books = ${qty}, avg_cost = ${movingAverage(0, '0', qty, cost)}
      where id = ${item}`);
  });
}
