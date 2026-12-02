// In-memory mock of the inventory API state, seeded from CONTRACT 10.1 (volumes as in the revised contract).
import type {
  AdjustmentStatus,
  MovementType,
  ReservationStatus,
  TransferStatus,
} from '@repo/contracts';

export const id = (n: number): string =>
  `00000000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`;
export const iso = (offsetDays = 0, offsetMs = 0): string =>
  new Date(Date.now() + offsetDays * 86_400_000 + offsetMs).toISOString();
export const day = (offsetDays = 0): string => iso(offsetDays).slice(0, 10);

export const ORG_K = id(1);
export const ORG_B = id(2);
export const WH = { AMS: id(10), RTM: id(11), LDN: id(12) };

export interface MUser {
  id: string;
  name: string;
  email: string;
  orgId: string;
  orgName: string;
  roles: { role: string; scope: { type: string; id: string } | null }[];
  can: string;
  cannot: string;
}

const K = 'Kestrel Supply Co.';
export const users: MUser[] = [
  {
    id: id(200),
    name: 'Ava Admin',
    email: 'ava@kestrel.example',
    orgId: ORG_K,
    orgName: K,
    roles: [{ role: 'admin', scope: null }],
    can: 'Everything, incl. valuation and integrity.',
    cannot: "Can't approve her own large adjustments.",
  },
  {
    id: id(201),
    name: 'Marco Manager',
    email: 'marco@kestrel.example',
    orgId: ORG_K,
    orgName: K,
    roles: [{ role: 'warehouse_manager', scope: { type: 'warehouse', id: WH.AMS } }],
    can: "All stock ops in Amsterdam, approves others' adjustments.",
    cannot: 'Nothing in Rotterdam; no valuation.',
  },
  {
    id: id(202),
    name: 'Rosa Manager',
    email: 'rosa@kestrel.example',
    orgId: ORG_K,
    orgName: K,
    roles: [{ role: 'warehouse_manager', scope: { type: 'warehouse', id: WH.RTM } }],
    can: 'All stock ops in Rotterdam.',
    cannot: 'Nothing in Amsterdam; no valuation.',
  },
  {
    id: id(203),
    name: 'Carl Clerk',
    email: 'carl@kestrel.example',
    orgId: ORG_K,
    orgName: K,
    roles: [{ role: 'clerk', scope: { type: 'warehouse', id: WH.AMS } }],
    can: 'Receive, issue, transfer, request adjustments in Amsterdam.',
    cannot: "Never sees costs; can't approve.",
  },
  {
    id: id(204),
    name: 'Sam Sales',
    email: 'sam@kestrel.example',
    orgId: ORG_K,
    orgName: K,
    roles: [{ role: 'sales', scope: null }],
    can: 'Reserve, fulfil and release stock.',
    cannot: 'No costs; no other stock moves.',
  },
  {
    id: id(205),
    name: 'Aude Auditor',
    email: 'aude@kestrel.example',
    orgId: ORG_K,
    orgName: K,
    roles: [{ role: 'auditor', scope: null }],
    can: 'Reads everything incl. costs, ledger and integrity.',
    cannot: "Can't change anything.",
  },
  {
    id: id(206),
    name: 'Bram Admin',
    email: 'bram@brindlewood.example',
    orgId: ORG_B,
    orgName: 'Brindlewood Traders',
    roles: [{ role: 'admin', scope: null }],
    can: 'Everything in Brindlewood.',
    cannot: 'Sees nothing of Kestrel.',
  },
];

export const warehouses = [
  { id: WH.AMS, orgId: ORG_K, code: 'AMS', name: 'Amsterdam DC' },
  { id: WH.RTM, orgId: ORG_K, code: 'RTM', name: 'Rotterdam Port' },
  { id: WH.LDN, orgId: ORG_B, code: 'LDN', name: 'Leeds Depot' },
];

export interface MItem {
  id: string;
  orgId: string;
  sku: string;
  name: string;
  unit: string;
  lotTracked: boolean;
  /** Minor units per unit. */
  avg: number;
}
const itemDefs: [string, string, string, boolean, number][] = [
  ['SAL-500', 'Saline solution 500 ml', 'bottle', true, 180],
  ['GLV-NIT-M', 'Nitrile gloves M, box of 100', 'box', false, 650],
  ['SAN-1L', 'Hand sanitiser 1 L', 'bottle', true, 420],
  ['COF-1KG', 'Coffee beans 1 kg', 'bag', true, 1850],
  ['OAT-1L', 'Oat drink 1 L', 'carton', true, 145],
  ['TAPE-50', 'Packing tape 50 m', 'roll', false, 210],
  ['WRAP-23', 'Pallet wrap 23 um', 'roll', false, 1290],
  ['LBL-ROLL', 'Barcode labels, roll', 'roll', false, 380],
  ['CTN-M', 'Shipping carton M', 'piece', false, 95],
  ['CTN-L', 'Shipping carton L', 'piece', false, 140],
  ['PAP-THM', 'Thermal paper roll', 'roll', false, 160],
  ['VITC-60', 'Vitamin C tablets, 60', 'tub', true, 330],
];
export const items: MItem[] = [
  ...itemDefs.map(([sku, name, unit, lotTracked, avg], i) => ({
    id: id(100 + i),
    orgId: ORG_K,
    sku,
    name,
    unit,
    lotTracked,
    avg,
  })),
  {
    id: id(120),
    orgId: ORG_B,
    sku: 'BRK-01',
    name: 'Brake pad set',
    unit: 'set',
    lotTracked: false,
    avg: 2500,
  },
  {
    id: id(121),
    orgId: ORG_B,
    sku: 'OIL-5L',
    name: 'Engine oil 5 L',
    unit: 'can',
    lotTracked: false,
    avg: 3100,
  },
];
export const itemBySku = (sku: string): MItem => {
  const it = items.find((i) => i.sku === sku);
  if (!it) throw new Error(`seed: unknown sku ${sku}`);
  return it;
};

export interface MLot {
  id: string;
  itemId: string;
  warehouseId: string;
  code: string;
  expiryDate: string;
  onHand: number;
}
export interface MMove {
  id: string;
  seq: number;
  itemId: string;
  warehouseId: string;
  lotId: string | null;
  type: MovementType;
  qty: number;
  unitCost: number;
  referenceType: 'receipt' | 'issue' | 'reservation' | 'transfer' | 'adjustment';
  referenceId: string | null;
  note: string | null;
  createdBy: string;
  createdAt: string;
}
export interface MReservation {
  id: string;
  itemId: string;
  warehouseId: string;
  qty: number;
  salesOrderRef: string;
  status: ReservationStatus;
  createdBy: string;
  createdAt: string;
  closedAt: string | null;
}
export interface MTransfer {
  id: string;
  itemId: string;
  fromWarehouseId: string;
  toWarehouseId: string;
  qty: number;
  status: TransferStatus;
  createdBy: string;
  shippedAt: string;
  receivedAt: string | null;
  cancelledAt: string | null;
  closedBy: string | null;
  lots: { lotId: string | null; lotCode: string | null; expiryDate: string | null; qty: number }[];
  unitCost: number;
}
export interface MAdjustment {
  id: string;
  itemId: string;
  warehouseId: string;
  lotId: string | null;
  qty: number;
  reason: string;
  value: number;
  status: AdjustmentStatus;
  requestedBy: string;
  decidedBy: string | null;
  requestedAt: string;
  decidedAt: string | null;
}

export const lots: MLot[] = [];
export const moves: MMove[] = [];
export const reservations: MReservation[] = [];
export const transfers: MTransfer[] = [];
export const adjustments: MAdjustment[] = [];
export const bal = new Map<string, { onHand: number; reserved: number }>();
export const reorder = new Map<string, number>();

export const balKey = (itemId: string, wh: string): string => `${itemId}|${wh}`;
export function balOf(itemId: string, wh: string): { onHand: number; reserved: number } {
  const k = balKey(itemId, wh);
  let b = bal.get(k);
  if (!b) {
    b = { onHand: 0, reserved: 0 };
    bal.set(k, b);
  }
  return b;
}

let counter = 1000;
export const nextId = (): string => id(++counter);

export function addMove(
  m: Omit<MMove, 'id' | 'seq' | 'createdAt'> & { createdAt?: string },
): MMove {
  const move: MMove = {
    ...m,
    id: nextId(),
    seq: moves.length + 1,
    createdAt: m.createdAt ?? iso(),
  };
  moves.push(move);
  balOf(m.itemId, m.warehouseId).onHand += m.qty;
  const lot = lots.find((l) => l.id === m.lotId);
  if (lot) lot.onHand += m.qty;
  return move;
}

export function findOrCreateLot(
  itemId: string,
  wh: string,
  code: string,
  expiryDate: string,
): MLot {
  let lot = lots.find((l) => l.itemId === itemId && l.warehouseId === wh && l.code === code);
  if (!lot) {
    lot = { id: nextId(), itemId, warehouseId: wh, code, expiryDate, onHand: 0 };
    lots.push(lot);
  }
  return lot;
}

function seed(): void {
  const by = users[0]?.id ?? id(200);
  const receive = (sku: string, wh: string, qty: number, lot?: [string, number], daysAgo = 30) => {
    const it = itemBySku(sku);
    const l = lot ? findOrCreateLot(it.id, wh, lot[0], day(lot[1])) : null;
    addMove({
      itemId: it.id,
      warehouseId: wh,
      lotId: l?.id ?? null,
      type: 'receipt',
      qty,
      unitCost: it.avg,
      referenceType: 'receipt',
      referenceId: null,
      note: 'Seed receipt',
      createdBy: by,
      createdAt: iso(-daysAgo),
    });
  };
  receive('SAL-500', WH.AMS, 40, ['L-EXP', -5], 60);
  receive('SAL-500', WH.AMS, 1600, ['L-NEAR', 10]);
  receive('SAL-500', WH.AMS, 400, ['L-LATE', 120]);
  receive('SAL-500', WH.RTM, 200, ['L-R1', 90]);
  receive('GLV-NIT-M', WH.AMS, 500);
  receive('GLV-NIT-M', WH.RTM, 300);
  receive('SAN-1L', WH.AMS, 300, ['S-1', 200]);
  receive('SAN-1L', WH.RTM, 120, ['S-2', 180]);
  receive('COF-1KG', WH.AMS, 2100, ['C-1', 150]);
  receive('OAT-1L', WH.AMS, 400, ['O-1', 100]);
  receive('OAT-1L', WH.RTM, 250, ['O-2', 90]);
  receive('TAPE-50', WH.AMS, 400);
  receive('TAPE-50', WH.RTM, 40);
  receive('WRAP-23', WH.AMS, 200);
  receive('WRAP-23', WH.RTM, 150);
  receive('LBL-ROLL', WH.AMS, 300);
  receive('LBL-ROLL', WH.RTM, 100);
  receive('CTN-M', WH.AMS, 1000);
  receive('CTN-M', WH.RTM, 500);
  receive('CTN-L', WH.AMS, 800);
  receive('PAP-THM', WH.AMS, 600);
  receive('PAP-THM', WH.RTM, 200);
  receive('VITC-60', WH.AMS, 350, ['V-1', 240]);
  receive('BRK-01', WH.LDN, 80);
  receive('OIL-5L', WH.LDN, 60);
  reorder.set(balKey(itemBySku('TAPE-50').id, WH.RTM), 100);

  const glv = itemBySku('GLV-NIT-M');
  balOf(glv.id, WH.AMS).reserved = 20;
  reservations.push({
    id: nextId(),
    itemId: glv.id,
    warehouseId: WH.AMS,
    qty: 20,
    salesOrderRef: 'SO-1042',
    status: 'active',
    createdBy: users[4]?.id ?? by,
    createdAt: iso(-2),
    closedAt: null,
  });

  const ctn = itemBySku('CTN-M');
  const tid = nextId();
  addMove({
    itemId: ctn.id,
    warehouseId: WH.AMS,
    lotId: null,
    type: 'transfer_out',
    qty: -50,
    unitCost: ctn.avg,
    referenceType: 'transfer',
    referenceId: tid,
    note: 'Shipped to RTM',
    createdBy: by,
    createdAt: iso(-1),
  });
  transfers.push({
    id: tid,
    itemId: ctn.id,
    fromWarehouseId: WH.AMS,
    toWarehouseId: WH.RTM,
    qty: 50,
    status: 'shipped',
    createdBy: by,
    shippedAt: iso(-1),
    receivedAt: null,
    cancelledAt: null,
    closedBy: null,
    lots: [{ lotId: null, lotCode: null, expiryDate: null, qty: 50 }],
    unitCost: ctn.avg,
  });

  const wrap = itemBySku('WRAP-23');
  adjustments.push({
    id: nextId(),
    itemId: wrap.id,
    warehouseId: WH.RTM,
    lotId: null,
    qty: -50,
    reason: 'Water damage in aisle 4',
    value: 50 * wrap.avg,
    status: 'pending_approval',
    requestedBy: users[2]?.id ?? by,
    decidedBy: null,
    requestedAt: iso(-1),
    decidedAt: null,
  });
}
seed();
