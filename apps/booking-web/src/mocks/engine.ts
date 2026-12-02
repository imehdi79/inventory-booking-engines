// In-memory booking domain for the MSW mocks (CONTRACT 10.2 seed). Deliberately small: it mimics
// the API's observable behaviour (restrictions, holds, allotments, field visibility), not its internals.
import {
  addDays,
  applyBps,
  BOOKING_ROLE_PERMISSIONS,
  localDate,
  nightsBetween,
  type BookingRole,
  type BookingStatus,
  type CancellationPolicyCode,
  type Me,
  type Money,
  type RestrictionReason,
} from '@repo/contracts';

const uid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const CCY = 'EUR';
export const HOLD_TTL_MS = 10 * 60 * 1000;
const REASON_ORDER: RestrictionReason[] = ['STOP_SELL', 'NO_AVAILABILITY', 'CTA', 'CTD', 'MIN_LOS'];

export class Problem extends Error {
  constructor(
    readonly code: string,
    readonly detail: string,
    readonly extra: Record<string, unknown> = {},
  ) {
    super(detail);
  }
}

// ---------- static entities ----------

export interface Org {
  id: string;
  name: string;
  kind: 'hotel_group' | 'agency';
  markupBps: number;
}
export interface MockUser {
  id: string;
  name: string;
  email: string;
  org: Org;
  role: BookingRole;
  can: string;
  cannot: string;
}
interface Prop {
  id: string;
  code: string;
  name: string;
  tz: string;
  org: string;
  horizon: number;
}
export interface RoomTypeRec {
  id: string;
  propertyId: string;
  code: string;
  name: string;
  total: number;
  base: number;
}
export interface PlanRec {
  id: string;
  propertyId: string;
  code: string;
  name: string;
  policy: CancellationPolicyCode;
  parent: string | null;
  adjust: number | null;
}
export interface ContractRec {
  id: string;
  hotelOrg: string;
  agencyOrg: string;
  propertyId: string;
  discountBps: number;
  freeSale: boolean;
  releaseDays: number;
}

const ORGS = {
  larkspur: { id: uid(1), name: 'Larkspur Hotel Group', kind: 'hotel_group', markupBps: 0 },
  corvid: { id: uid(2), name: 'Corvid Inns', kind: 'hotel_group', markupBps: 0 },
  bluefin: { id: uid(3), name: 'Bluefin Travel', kind: 'agency', markupBps: 1200 },
  wanderlark: { id: uid(4), name: 'Wanderlark Tours', kind: 'agency', markupBps: 1500 },
} as const satisfies Record<string, Org>;
export const orgById = (id: string): Org | undefined =>
  Object.values(ORGS).find((o) => o.id === id);

const u = (
  n: number,
  name: string,
  email: string,
  org: Org,
  role: BookingRole,
  can: string,
  cannot: string,
): MockUser => ({ id: uid(n), name, email, org, role, can, cannot });

export const USERS: MockUser[] = [
  u(
    11,
    'Hana Admin',
    'hana@larkspur.example',
    ORGS.larkspur,
    'hotel_admin',
    'Everything for Larkspur, incl. cancelling bookings.',
    'Never sees agency sell prices or margins.',
  ),
  u(
    12,
    'Rafael Revenue',
    'rafael@larkspur.example',
    ORGS.larkspur,
    'revenue_manager',
    'ARI, contracts and allotments; sees net.',
    "Can't cancel bookings; no sell or margin.",
  ),
  u(
    13,
    'Fiona Desk',
    'fiona@larkspur.example',
    ORGS.larkspur,
    'front_desk',
    'Sees bookings and guests.',
    "No money fields at all; can't edit ARI.",
  ),
  u(
    14,
    'Maya Manager',
    'maya@bluefin.example',
    ORGS.bluefin,
    'agency_manager',
    'Books and cancels; sees net, sell and margin.',
    "Can't edit hotel ARI.",
  ),
  u(
    15,
    'Alex Agent',
    'alex@bluefin.example',
    ORGS.bluefin,
    'agency_agent',
    'Searches and books; sees the sell price.',
    "No net or margin; can't cancel.",
  ),
  u(
    16,
    'Theo Manager',
    'theo@wanderlark.example',
    ORGS.wanderlark,
    'agency_manager',
    'Books from free sale only.',
    "Can't see Bluefin's contract or allotment.",
  ),
  u(
    17,
    'Olga Admin',
    'olga@corvid.example',
    ORGS.corvid,
    'hotel_admin',
    'Everything for Corvid.',
    'Sees nothing of Larkspur.',
  ),
];

export const toMe = (user: MockUser): Me => ({
  userId: user.id,
  name: user.name,
  email: user.email,
  orgId: user.org.id,
  orgName: user.org.name,
  orgKind: user.org.kind,
  roles: [{ role: user.role, scope: null }],
  permissions: [...BOOKING_ROLE_PERMISSIONS[user.role]],
});

const PROPS: Prop[] = [
  {
    id: uid(21),
    code: 'LQ',
    name: 'Larkspur Quay',
    tz: 'Europe/Lisbon',
    org: ORGS.larkspur.id,
    horizon: 120,
  },
  {
    id: uid(22),
    code: 'LP',
    name: 'Larkspur Pines',
    tz: 'Europe/Vienna',
    org: ORGS.larkspur.id,
    horizon: 120,
  },
  {
    id: uid(23),
    code: 'CV',
    name: 'Corvid Inn Riverside',
    tz: 'Europe/Berlin',
    org: ORGS.corvid.id,
    horizon: 30,
  },
];
const rt = (
  n: number,
  p: number,
  code: string,
  name: string,
  total: number,
  base: number,
): RoomTypeRec => ({
  id: uid(n),
  propertyId: uid(p),
  code,
  name,
  total,
  base,
});
export const ROOM_TYPES: RoomTypeRec[] = [
  rt(31, 21, 'STD', 'Standard Double', 60, 12000),
  rt(32, 21, 'SUP', 'Superior', 10, 16500),
  rt(33, 21, 'STE', 'Suite', 3, 29000),
  rt(34, 21, 'FAM', 'Family', 4, 21000),
  rt(35, 22, 'STD', 'Standard Double', 15, 11000),
  rt(36, 22, 'SUP', 'Superior', 8, 15000),
  rt(37, 22, 'CHL', 'Chalet Suite', 2, 34000),
  rt(38, 23, 'CLS', 'Classic', 10, 9000),
  rt(39, 23, 'DLX', 'Deluxe', 5, 13000),
];
const plans = (bar: number, prop: number): PlanRec[] => [
  {
    id: uid(bar),
    propertyId: uid(prop),
    code: 'BAR',
    name: 'Best available rate',
    policy: 'FLEX_2D_FIRST_NIGHT',
    parent: null,
    adjust: null,
  },
  {
    id: uid(bar + 1),
    propertyId: uid(prop),
    code: 'NONREF',
    name: 'Non-refundable',
    policy: 'NON_REFUNDABLE',
    parent: uid(bar),
    adjust: -1000,
  },
];
export const PLANS: PlanRec[] = [...plans(41, 21), ...plans(43, 22), ...plans(45, 23)];
export const CONTRACTS: ContractRec[] = [
  {
    id: uid(51),
    hotelOrg: ORGS.larkspur.id,
    agencyOrg: ORGS.bluefin.id,
    propertyId: uid(21),
    discountBps: 1500,
    freeSale: true,
    releaseDays: 7,
  },
  {
    id: uid(52),
    hotelOrg: ORGS.larkspur.id,
    agencyOrg: ORGS.bluefin.id,
    propertyId: uid(22),
    discountBps: 1000,
    freeSale: true,
    releaseDays: 7,
  },
  {
    id: uid(53),
    hotelOrg: ORGS.larkspur.id,
    agencyOrg: ORGS.wanderlark.id,
    propertyId: uid(21),
    discountBps: 1000,
    freeSale: true,
    releaseDays: 7,
  },
  {
    id: uid(54),
    hotelOrg: ORGS.corvid.id,
    agencyOrg: ORGS.wanderlark.id,
    propertyId: uid(23),
    discountBps: 800,
    freeSale: true,
    releaseDays: 7,
  },
];

export const propOf = (id: string): Prop | undefined => PROPS.find((p) => p.id === id);
export const todayOf = (propertyId: string): string => localDate(propOf(propertyId)?.tz ?? 'UTC');
const nightsOf = (from: string, to: string): string[] =>
  Array.from({ length: Math.max(0, nightsBetween(from, to)) }, (_, i) => addDays(from, i));
export const range = (from: string, toInclusive: string): string[] =>
  nightsOf(from, addDays(toInclusive, 1));
const weekdayOf = (d: string): number => {
  const w = new Date(`${d}T00:00:00Z`).getUTCDay();
  return w === 0 ? 7 : w;
};
const nextFridayAfter = (d: string): string => {
  const diff = (5 - weekdayOf(d) + 7) % 7;
  return addDays(d, diff === 0 ? 7 : diff);
};

// ---------- field visibility (CONTRACT 5.7) ----------

type Group = 'price' | 'net' | 'sell' | 'margin';
const VISIBLE: Record<BookingRole, readonly Group[]> = {
  hotel_admin: ['price', 'net'],
  revenue_manager: ['price', 'net'],
  front_desk: [],
  agency_manager: ['price', 'net', 'sell', 'margin'],
  agency_agent: ['sell'],
};
export const sees = (user: MockUser, g: Group): boolean => VISIBLE[user.role].includes(g);

export interface Amounts {
  price: number;
  net?: number;
  sell?: number;
  margin?: number;
}
const m = (amountMinor: number): Money => ({ amountMinor, currency: CCY });

/** Keys present only if the caller's role may see them; `suffix` is '' for nights, 'Total' for totals. */
export function shapeMoney(
  user: MockUser,
  a: Amounts,
  suffix: '' | 'Total',
): Record<string, Money> {
  const out: Record<string, Money> = {};
  for (const g of VISIBLE[user.role]) {
    const v = a[g];
    if (v !== undefined) out[`${g}${suffix}`] = m(v);
  }
  return out;
}

// ---------- ARI ----------

interface Override {
  total?: number;
  stopSell?: boolean;
  price?: number;
  minLos?: number;
  cta?: boolean;
  ctd?: boolean;
}
const overrides = new Map<string, Override>();
const used = new Map<string, { freeHeld: number; freeSold: number }>();
const allotUsed = new Map<string, { held: number; sold: number }>();
const allotSet = new Map<string, number>();

export interface Cell {
  total: number;
  allotted: number;
  freeSold: number;
  freeHeld: number;
  stopSell: boolean;
  price: number;
  minLos: number;
  cta: boolean;
  ctd: boolean;
}

function defaultAllot(c: ContractRec, r: RoomTypeRec, night: string): number {
  const p = propOf(c.propertyId);
  const today = todayOf(c.propertyId);
  const inRange =
    nightsBetween(today, night) >= 0 && nightsBetween(today, night) < (p?.horizon ?? 0);
  return c.id === uid(51) && r.code === 'STD' && inRange ? 2 : 0;
}
export const allotOf = (c: ContractRec, r: RoomTypeRec, night: string): number =>
  allotSet.get(`${c.id}|${r.id}|${night}`) ?? defaultAllot(c, r, night);

export function cellFor(r: RoomTypeRec, night: string): Cell {
  const p = propOf(r.propertyId);
  const today = todayOf(r.propertyId);
  const idx = nightsBetween(today, night);
  const inRange = idx >= 0 && idx < (p?.horizon ?? 0);
  const wd = weekdayOf(night);
  const o = overrides.get(`${r.id}|${night}`) ?? {};
  const u2 = used.get(`${r.id}|${night}`) ?? { freeHeld: 0, freeSold: 0 };
  const allotted = CONTRACTS.filter((c) => c.propertyId === r.propertyId).reduce(
    (s, c) => s + allotOf(c, r, night),
    0,
  );
  return {
    total: o.total ?? (inRange ? r.total : 0),
    allotted,
    freeSold: u2.freeSold,
    freeHeld: u2.freeHeld,
    stopSell:
      o.stopSell ??
      (r.propertyId === uid(21) &&
        r.code === 'STE' &&
        night === nextFridayAfter(todayOf(r.propertyId))),
    price: o.price ?? Math.round(r.base * (wd === 5 || wd === 6 ? 1.2 : 1)),
    minLos: o.minLos ?? (r.propertyId === uid(21) && r.code === 'STD' && wd === 5 ? 2 : 1),
    cta: o.cta ?? (r.propertyId === uid(21) && r.code === 'SUP' && wd === 7),
    ctd: o.ctd ?? (r.propertyId === uid(22) && r.code === 'STD' && wd === 1),
  };
}

export function applyAri(
  r: RoomTypeRec,
  from: string,
  to: string,
  weekdays: number[] | undefined,
  set: Override,
): number {
  let n = 0;
  for (const night of range(from, to)) {
    if (weekdays && !weekdays.includes(weekdayOf(night))) continue;
    const c = cellFor(r, night);
    if (set.total !== undefined && set.total < c.allotted + c.freeSold + c.freeHeld) {
      throw new Problem(
        'CAPACITY_BELOW_USAGE',
        `Total ${set.total} is below current usage on ${night}.`,
      );
    }
    overrides.set(`${r.id}|${night}`, { ...overrides.get(`${r.id}|${night}`), ...set });
    n += 1;
  }
  return n;
}

/** Rooms the caller can still take on a night. `contract` null = hotel view (everything). */
function roomsAvailable(r: RoomTypeRec, night: string, contract: ContractRec | null): number {
  const c = cellFor(r, night);
  const free = Math.max(0, c.total - c.allotted - c.freeSold - c.freeHeld);
  if (!contract) {
    const aUsed = CONTRACTS.reduce((s, k) => {
      const x = allotUsed.get(`${k.id}|${r.id}|${night}`);
      return s + (x ? x.held + x.sold : 0);
    }, 0);
    return Math.max(0, c.total - c.freeSold - c.freeHeld - aUsed);
  }
  const x = allotUsed.get(`${contract.id}|${r.id}|${night}`) ?? { held: 0, sold: 0 };
  const aLeft = Math.max(0, allotOf(contract, r, night) - x.held - x.sold);
  return aLeft + (contract.freeSale ? free : 0);
}

// ---------- availability and pricing ----------

export interface Evaluated {
  reasons: RestrictionReason[];
  roomsLeft: number;
  nights: (Amounts & { night: string })[];
  totals: Amounts;
}

export function evaluate(
  r: RoomTypeRec,
  plan: PlanRec,
  checkIn: string,
  checkOut: string,
  rooms: number,
  contract: ContractRec | null,
  markupBps: number,
): Evaluated {
  const found = new Set<RestrictionReason>();
  let left = Number.POSITIVE_INFINITY;
  const nights = nightsOf(checkIn, checkOut).map((night) => {
    const c = cellFor(r, night);
    if (c.stopSell) found.add('STOP_SELL');
    const avail = roomsAvailable(r, night, contract);
    left = Math.min(left, avail);
    if (avail < rooms) found.add('NO_AVAILABILITY');
    const price = plan.adjust === null ? c.price : applyBps(c.price, plan.adjust);
    const a: Amounts & { night: string } = { night, price };
    if (contract) {
      a.net = applyBps(price, -contract.discountBps);
      a.sell = applyBps(a.net, markupBps);
      a.margin = a.sell - a.net;
    }
    return a;
  });
  if (cellFor(r, checkIn).cta) found.add('CTA');
  if (cellFor(r, checkOut).ctd) found.add('CTD');
  if (cellFor(r, checkIn).minLos > nights.length) found.add('MIN_LOS');
  const sum = (k: 'price' | 'net' | 'sell' | 'margin'): number | undefined =>
    nights[0]?.[k] === undefined ? undefined : nights.reduce((s, n) => s + (n[k] ?? 0), 0) * rooms;
  return {
    reasons: REASON_ORDER.filter((x) => found.has(x)),
    roomsLeft: Number.isFinite(left) ? left : 0,
    nights,
    totals: { price: sum('price') ?? 0, net: sum('net'), sell: sum('sell'), margin: sum('margin') },
  };
}

// ---------- bookings ----------

export interface BookingEventRec {
  id: string;
  seq: string;
  bookingId: string;
  type: BookingStatus;
  fromStatus: BookingStatus | null;
  toStatus: BookingStatus;
  actorUserId: string | null;
  data: Record<string, unknown>;
  createdAt: string;
}
export interface BookingRec {
  id: string;
  ref: string;
  hotelOrgId: string;
  agencyOrgId: string;
  propertyId: string;
  roomTypeId: string;
  ratePlanId: string;
  contractId: string;
  checkIn: string;
  checkOut: string;
  rooms: number;
  guestName: string;
  status: BookingStatus;
  holdExpiresAt: number;
  totals: Amounts;
  penalty: { net: number; sell: number } | null;
  chargeId: string | null;
  createdBy: string;
  createdAt: number;
  confirmedAt: number | null;
  cancelledAt: number | null;
  expiredAt: number | null;
  nights: { night: string; source: 'allotment' | 'free'; a: Amounts }[];
  events: BookingEventRec[];
}

export const bookings: BookingRec[] = [];
export const charges = new Map<string, string>();
let seq = 0;
const iso = (ms: number): string => new Date(ms).toISOString();

function pushEvent(b: BookingRec, to: BookingStatus, actor: string | null): void {
  seq += 1;
  b.events.push({
    id: crypto.randomUUID(),
    seq: String(seq),
    bookingId: b.id,
    type: to,
    fromStatus: b.events.at(-1)?.toStatus ?? null,
    toStatus: to,
    actorUserId: actor,
    data: {},
    createdAt: iso(Date.now()),
  });
  b.status = to;
  pushChannel(b.hotelOrgId, `booking.${to}`);
}

function bump(b: BookingRec, field: 'held' | 'sold', delta: number): void {
  const r = ROOM_TYPES.find((x) => x.id === b.roomTypeId);
  if (!r) return;
  for (const n of b.nights) {
    if (n.source === 'allotment') {
      const k = `${b.contractId}|${r.id}|${n.night}`;
      const x = allotUsed.get(k) ?? { held: 0, sold: 0 };
      x[field] += delta * b.rooms;
      allotUsed.set(k, x);
    } else {
      const k = `${r.id}|${n.night}`;
      const x = used.get(k) ?? { freeHeld: 0, freeSold: 0 };
      if (field === 'held') x.freeHeld += delta * b.rooms;
      else x.freeSold += delta * b.rooms;
      used.set(k, x);
    }
  }
}

/** Lazy sweeper: a hold past its TTL becomes `expired` and gives its rooms back. */
export function touch(b: BookingRec): BookingRec {
  if (b.status === 'held' && Date.now() > b.holdExpiresAt) {
    bump(b, 'held', -1);
    b.expiredAt = Date.now();
    pushEvent(b, 'expired', null);
  }
  return b;
}

export function createHold(
  user: MockUser,
  req: {
    roomTypeId: string;
    ratePlanId: string;
    checkIn: string;
    checkOut: string;
    rooms: number;
    guestName: string;
  },
  contract: ContractRec,
): BookingRec {
  const r = ROOM_TYPES.find((x) => x.id === req.roomTypeId && x.propertyId === contract.propertyId);
  const plan = PLANS.find((x) => x.id === req.ratePlanId && x.propertyId === contract.propertyId);
  if (!r || !plan) throw new Problem('NOT_FOUND', 'Room type or rate plan not found.');
  const ev = evaluate(r, plan, req.checkIn, req.checkOut, req.rooms, contract, user.org.markupBps);
  if (ev.reasons.length === 1 && ev.reasons[0] === 'NO_AVAILABILITY') {
    throw new Problem('NO_AVAILABILITY', 'Not enough rooms for every night.');
  }
  if (ev.reasons.length > 0) {
    throw new Problem('RESTRICTION_VIOLATED', `Restricted: ${ev.reasons.join(', ')}.`, {
      reasons: ev.reasons,
    });
  }
  const now = Date.now();
  const b: BookingRec = {
    id: crypto.randomUUID(),
    ref: `LKS-${String(1000 + bookings.length + 1)}`,
    hotelOrgId: contract.hotelOrg,
    agencyOrgId: contract.agencyOrg,
    propertyId: contract.propertyId,
    roomTypeId: r.id,
    ratePlanId: plan.id,
    contractId: contract.id,
    checkIn: req.checkIn,
    checkOut: req.checkOut,
    rooms: req.rooms,
    guestName: req.guestName,
    status: 'held',
    holdExpiresAt: now + HOLD_TTL_MS,
    totals: ev.totals,
    penalty: null,
    chargeId: null,
    createdBy: user.id,
    createdAt: now,
    confirmedAt: null,
    cancelledAt: null,
    expiredAt: null,
    nights: ev.nights.map((n) => ({
      night: n.night,
      source: roomsFromAllotment(r, n.night, contract, req.rooms) ? 'allotment' : 'free',
      a: {
        price: n.price * req.rooms,
        net: n.net === undefined ? undefined : n.net * req.rooms,
        sell: n.sell === undefined ? undefined : n.sell * req.rooms,
        margin: n.margin === undefined ? undefined : n.margin * req.rooms,
      },
    })),
    events: [],
  };
  bookings.push(b);
  pushEvent(b, 'held', user.id);
  bump(b, 'held', 1);
  return b;
}

const roomsFromAllotment = (
  r: RoomTypeRec,
  night: string,
  c: ContractRec,
  rooms: number,
): boolean => {
  const x = allotUsed.get(`${c.id}|${r.id}|${night}`) ?? { held: 0, sold: 0 };
  return allotOf(c, r, night) - x.held - x.sold >= rooms;
};

export function confirmBooking(b: BookingRec, token: string, actor: string): BookingRec {
  touch(b);
  if (b.status === 'expired') throw new Problem('HOLD_EXPIRED', 'The hold has expired.');
  if (b.status !== 'held')
    throw new Problem('INVALID_TRANSITION', `Cannot confirm a ${b.status} booking.`);
  if (token === 'tok_declined') throw new Problem('PAYMENT_DECLINED', 'The card was declined.');
  const existing = charges.get(b.id);
  if (!existing) {
    charges.set(b.id, `ch_${b.id.slice(0, 8)}`);
    // The provider records the charge, then the call times out: only the first call fails.
    if (token === 'tok_timeout') {
      throw new Problem(
        'PAYMENT_TIMEOUT',
        'The payment provider timed out. The charge may have gone through.',
      );
    }
  }
  b.chargeId = charges.get(b.id) ?? null;
  bump(b, 'held', -1);
  bump(b, 'sold', 1);
  b.confirmedAt = Date.now();
  pushEvent(b, 'confirmed', actor);
  return b;
}

export function quoteFor(b: BookingRec): {
  net: number;
  sell: number;
  free: boolean;
  policy: CancellationPolicyCode;
  localDate: string;
} {
  const plan = PLANS.find((p) => p.id === b.ratePlanId);
  const policy = plan?.policy ?? 'NON_REFUNDABLE';
  const today = todayOf(b.propertyId);
  const first = b.nights[0]?.a ?? { price: 0 };
  const all = b.totals;
  const free =
    b.status === 'held' ||
    (policy === 'FLEX_2D_FIRST_NIGHT' && nightsBetween(today, b.checkIn) >= 2);
  if (free) return { net: 0, sell: 0, free, policy, localDate: today };
  const part = policy === 'FLEX_2D_FIRST_NIGHT' ? first : all;
  return { net: part.net ?? 0, sell: part.sell ?? 0, free, policy, localDate: today };
}

export function cancelBooking(b: BookingRec, actor: string): BookingRec {
  touch(b);
  if (b.status !== 'held' && b.status !== 'confirmed') {
    throw new Problem('INVALID_TRANSITION', `Cannot cancel a ${b.status} booking.`);
  }
  const q = quoteFor(b);
  bump(b, b.status === 'held' ? 'held' : 'sold', -1);
  b.penalty = { net: q.net, sell: q.sell };
  b.cancelledAt = Date.now();
  pushEvent(b, 'cancelled', actor);
  return b;
}

// ---------- allotments ----------

export function usageOf(
  c: ContractRec,
  r: RoomTypeRec,
  night: string,
): { held: number; sold: number } {
  return allotUsed.get(`${c.id}|${r.id}|${night}`) ?? { held: 0, sold: 0 };
}
export function setAllot(
  c: ContractRec,
  r: RoomTypeRec,
  from: string,
  to: string,
  rooms: number,
): void {
  for (const night of range(from, to)) {
    const cell = cellFor(r, night);
    const others = cell.allotted - allotOf(c, r, night);
    if (rooms + others + cell.freeSold + cell.freeHeld > cell.total) {
      throw new Problem('NO_AVAILABILITY', `Carve-out exceeds free capacity on ${night}.`);
    }
    const x = usageOf(c, r, night);
    if (rooms < x.held + x.sold)
      throw new Problem('CAPACITY_BELOW_USAGE', `Allotment below usage on ${night}.`);
  }
  for (const night of range(from, to)) allotSet.set(`${c.id}|${r.id}|${night}`, rooms);
  pushChannel(c.hotelOrg, 'ari.updated');
}

// ---------- channel events ----------

interface ChannelRec {
  id: string;
  orgId: string;
  seq: number;
  type: string;
  createdMs: number;
  plan: 'ok' | 'retry' | 'dead';
}
export const channel: ChannelRec[] = [];
let chSeq = 0;
export function pushChannel(orgId: string, type: string, createdMs = Date.now()): void {
  chSeq += 1;
  // Every third event hits the simulated 20% failure once; the retry succeeds ~2.5 s later.
  channel.push({
    id: crypto.randomUUID(),
    orgId,
    seq: chSeq,
    type,
    createdMs,
    plan: chSeq % 3 === 0 ? 'retry' : chSeq === 5 ? 'dead' : 'ok',
  });
}

export function channelView(c: ChannelRec, now = Date.now()) {
  const d = (attempt: number, atMs: number, fail: boolean) => ({
    id: crypto.randomUUID(),
    attempt,
    attemptedAt: iso(atMs),
    httpStatus: fail ? 503 : 200,
    error: fail ? 'channel responded 503 (simulated failure)' : null,
    durationMs: fail ? 38 : 21,
  });
  let deliveries = [d(1, c.createdMs + 150, false)];
  let status: 'pending' | 'delivered' | 'dead' = 'delivered';
  if (c.plan === 'retry') {
    deliveries = [d(1, c.createdMs + 150, true)];
    if (now - c.createdMs > 2500) deliveries.push(d(2, c.createdMs + 2500, false));
    else status = 'pending';
  }
  if (c.plan === 'dead') {
    deliveries = Array.from({ length: 8 }, (_, i) => d(i + 1, c.createdMs + i * 2000, true));
    status = 'dead';
  }
  const last = deliveries.at(-1);
  return {
    id: c.id,
    type: c.type,
    status,
    attempts: deliveries.length,
    createdAt: iso(c.createdMs),
    deliveredAt: status === 'delivered' && last ? last.attemptedAt : null,
    lastError: status === 'delivered' ? null : (last?.error ?? null),
    deliveries,
  };
}

// ---------- seed ----------

function seed(): void {
  const user = (id: string): MockUser => {
    const f = USERS.find((x) => x.id === id);
    if (!f) throw new Error(`seed user ${id}`);
    return f;
  };
  const maya = user(uid(14));
  const theo = user(uid(16));
  const find = (id: number): ContractRec => {
    const f = CONTRACTS.find((c) => c.id === uid(id));
    if (!f) throw new Error(`seed contract ${id}`);
    return f;
  };
  const plan = (id: number) => uid(id);
  const t = (pid: number) => todayOf(uid(pid));
  const mk = (
    who: MockUser,
    c: ContractRec,
    roomType: number,
    rp: number,
    from: string,
    nights: number,
    rooms: number,
    name: string,
  ) =>
    createHold(
      who,
      {
        roomTypeId: uid(roomType),
        ratePlanId: plan(rp),
        checkIn: from,
        checkOut: addDays(from, nights),
        rooms,
        guestName: name,
      },
      c,
    );
  const done: BookingRec[] = [
    mk(maya, find(51), 31, 41, addDays(t(21), 10), 2, 1, 'Ines Moreira'),
    mk(maya, find(52), 36, 43, addDays(t(22), 20), 3, 1, 'Karl Weiss'),
    mk(theo, find(53), 31, 41, addDays(t(21), 15), 2, 1, 'Nuno Pinto'),
    mk(theo, find(54), 38, 45, addDays(t(23), 5), 2, 1, 'Lena Fischer'),
    mk(maya, find(52), 37, 43, addDays(t(22), 7), 1, 2, 'Sold-out seed'),
  ];
  for (const b of done) confirmBooking(b, 'tok_ok', b.createdBy);
  const soon = addDays(t(21), 1);
  // SUP is closed to arrival on Sundays
  const cancelled = mk(
    maya,
    find(51),
    32,
    41,
    weekdayOf(soon) === 7 ? addDays(soon, 1) : soon,
    2,
    1,
    'Marta Costa',
  );
  confirmBooking(cancelled, 'tok_ok', maya.id);
  cancelBooking(cancelled, maya.id);
  // spread the audit timestamps so lists look natural
  bookings.forEach((b, i) => {
    b.createdAt -= (bookings.length - i) * 3_600_000;
  });
  channel.length = 0;
  chSeq = 0;
  const base = Date.now() - 30 * 60_000;
  [
    'ari.updated',
    'booking.confirmed',
    'booking.confirmed',
    'ari.updated',
    'booking.cancelled',
    'booking.confirmed',
  ].forEach((ty, i) => {
    pushChannel(ORGS.larkspur.id, ty, base + i * 4 * 60_000);
  });
}
seed();

export { uid, iso };
