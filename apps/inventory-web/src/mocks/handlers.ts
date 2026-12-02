import { http, HttpResponse } from 'msw';
import type { z } from 'zod';
import {
  ERROR_CODES,
  INVENTORY_ROLE_PERMISSIONS,
  inventoryEndpoints as ep,
  type EndpointDef,
  type ErrorCode,
  type InventoryRole,
} from '@repo/contracts';
import {
  addMove,
  adjustments,
  bal,
  balOf,
  day,
  findOrCreateLot,
  iso,
  items,
  lots,
  moves,
  nextId,
  reorder,
  reservations,
  transfers,
  users,
  warehouses,
  type MAdjustment,
  type MItem,
  type MMove,
  type MTransfer,
  type MUser,
} from './db';

const API = import.meta.env.VITE_API_URL;
const CUR = 'EUR';
const THRESHOLD_MINOR = 50_000;
const COST_ROLES = ['admin', 'warehouse_manager', 'auditor'];

class Problem extends Error {
  constructor(
    readonly code: ErrorCode,
    detail?: string,
  ) {
    super(detail ?? ERROR_CODES[code].title);
  }
}

const money = (amountMinor: number) => ({ amountMinor: Math.round(amountMinor), currency: CUR });
const dec = (n: number): string => n.toFixed(6);
const permsOf = (u: MUser): string[] => [
  ...new Set(u.roles.flatMap((r) => INVENTORY_ROLE_PERMISSIONS[r.role as InventoryRole] ?? [])),
];
const seesCost = (u: MUser): boolean => u.roles.some((r) => COST_ROLES.includes(r.role));
const meOf = (u: MUser) => ({
  userId: u.id,
  name: u.name,
  email: u.email,
  orgId: u.orgId,
  orgName: u.orgName,
  orgKind: 'company' as const,
  roles: u.roles,
  permissions: permsOf(u),
});

/** Scope check for writes: some role grants the permission for this warehouse (or unscoped). */
function assertScope(u: MUser, perm: string, warehouseId: string): void {
  const ok = u.roles.some(
    (r) =>
      (INVENTORY_ROLE_PERMISSIONS[r.role as InventoryRole] ?? []).some((p) => p === perm) &&
      (r.scope === null || r.scope.id === warehouseId),
  );
  if (!ok) throw new Problem('FORBIDDEN', 'You have no access to that warehouse');
}

function itemOf(itemId: string, u: MUser): MItem {
  const it = items.find((i) => i.id === itemId && i.orgId === u.orgId);
  if (!it) throw new Problem('NOT_FOUND', 'Item not found');
  return it;
}

// ---- serializers (restricted keys are absent, not null) ----

const qtyOnBooks = (itemId: string): number =>
  [...bal.entries()]
    .filter(([k]) => k.startsWith(`${itemId}|`))
    .reduce((s, [, b]) => s + b.onHand, 0) +
  transfers
    .filter((t) => t.itemId === itemId && t.status === 'shipped')
    .reduce((s, t) => s + t.qty, 0);

const itemOut = (i: MItem, u: MUser) => ({
  id: i.id,
  sku: i.sku,
  name: i.name,
  unit: i.unit,
  lotTracked: i.lotTracked,
  qtyOnBooks: qtyOnBooks(i.id),
  ...(seesCost(u) ? { avgCost: dec(i.avg) } : {}),
});

const moveOut = (m: MMove, u: MUser) => ({
  id: m.id,
  seq: String(m.seq),
  itemId: m.itemId,
  warehouseId: m.warehouseId,
  lotId: m.lotId,
  type: m.type,
  qty: m.qty,
  referenceType: m.referenceType,
  referenceId: m.referenceId,
  note: m.note,
  createdBy: m.createdBy,
  createdAt: m.createdAt,
  ...(seesCost(u) ? { unitCost: dec(m.unitCost), value: money(Math.abs(m.qty) * m.unitCost) } : {}),
});

const transferOut = (t: MTransfer, u: MUser) => ({
  id: t.id,
  itemId: t.itemId,
  fromWarehouseId: t.fromWarehouseId,
  toWarehouseId: t.toWarehouseId,
  qty: t.qty,
  status: t.status,
  createdBy: t.createdBy,
  shippedAt: t.shippedAt,
  receivedAt: t.receivedAt,
  cancelledAt: t.cancelledAt,
  closedBy: t.closedBy,
  ...(seesCost(u) ? { value: money(t.qty * t.unitCost) } : {}),
});

const transferDetail = (t: MTransfer, u: MUser) => ({
  transfer: transferOut(t, u),
  lots: t.lots.map((l) => ({ lotId: l.lotId, lotCode: l.lotCode, qty: l.qty })),
});

const adjOut = (a: MAdjustment, u: MUser) => ({
  id: a.id,
  itemId: a.itemId,
  warehouseId: a.warehouseId,
  lotId: a.lotId,
  qty: a.qty,
  reason: a.reason,
  status: a.status,
  requestedBy: a.requestedBy,
  decidedBy: a.decidedBy,
  requestedAt: a.requestedAt,
  decidedAt: a.decidedAt,
  ...(seesCost(u) ? { value: money(a.value) } : {}),
});

// ---- stock operations ----

interface Pick {
  lotId: string | null;
  lotCode: string | null;
  expiryDate: string | null;
  qty: number;
}

/** Takes stock FEFO (expired lots never) and writes one movement per lot. */
function take(
  item: MItem,
  wh: string,
  qty: number,
  type: MMove['type'],
  referenceType: MMove['referenceType'],
  referenceId: string | null,
  by: string,
  opts: { ignoreReserved?: boolean; note?: string } = {},
): { picks: Pick[]; movements: MMove[] } {
  const b = balOf(item.id, wh);
  const available = b.onHand - (opts.ignoreReserved ? 0 : b.reserved);
  const picks: Pick[] = [];
  if (item.lotTracked) {
    const today = day();
    const usable = lots
      .filter(
        (l) =>
          l.itemId === item.id && l.warehouseId === wh && l.onHand > 0 && l.expiryDate >= today,
      )
      .sort((a, c) => a.expiryDate.localeCompare(c.expiryDate) || a.id.localeCompare(c.id));
    const total = usable.reduce((s, l) => s + l.onHand, 0);
    if (Math.min(total, available) < qty) throw new Problem('INSUFFICIENT_STOCK');
    let left = qty;
    for (const l of usable) {
      if (left === 0) break;
      const n = Math.min(left, l.onHand);
      picks.push({ lotId: l.id, lotCode: l.code, expiryDate: l.expiryDate, qty: n });
      left -= n;
    }
  } else {
    if (available < qty) throw new Problem('INSUFFICIENT_STOCK');
    picks.push({ lotId: null, lotCode: null, expiryDate: null, qty });
  }
  const movements = picks.map((p) =>
    addMove({
      itemId: item.id,
      warehouseId: wh,
      lotId: p.lotId,
      type,
      qty: -p.qty,
      unitCost: item.avg,
      referenceType,
      referenceId,
      note: opts.note ?? null,
      createdBy: by,
    }),
  );
  return { picks, movements };
}

function applyAdjustment(a: MAdjustment, by: string): void {
  const item = items.find((i) => i.id === a.itemId);
  if (!item) throw new Problem('NOT_FOUND');
  const b = balOf(a.itemId, a.warehouseId);
  if (a.qty < 0) {
    const lot = lots.find((l) => l.id === a.lotId);
    if (b.onHand + a.qty < b.reserved || (lot && lot.onHand + a.qty < 0))
      throw new Problem('INSUFFICIENT_STOCK');
  }
  addMove({
    itemId: a.itemId,
    warehouseId: a.warehouseId,
    lotId: a.lotId,
    type: 'adjustment',
    qty: a.qty,
    unitCost: item.avg,
    referenceType: 'adjustment',
    referenceId: a.id,
    note: a.reason,
    createdBy: by,
  });
}

// ---- routing helper ----

interface Ctx<E extends EndpointDef> {
  user: MUser;
  params: Record<string, string>;
  query: Record<string, string>;
  body: z.output<NonNullable<E['body']>>;
}

function route<E extends EndpointDef>(e: E, fn: (c: Ctx<E>) => unknown, auth = true) {
  const make = e.method === 'GET' ? http.get : http.post;
  return make(`${API}${e.path}`, async ({ request, params }) => {
    try {
      let user: MUser | undefined;
      if (auth) {
        const token = request.headers.get('Authorization')?.replace('Bearer ', '') ?? '';
        user = users.find((u) => `mock.${u.id}` === token);
        if (!user) throw new Problem('UNAUTHENTICATED');
        if (e.permission !== 'authenticated' && !permsOf(user).includes(e.permission))
          throw new Problem('FORBIDDEN', `Missing permission ${e.permission}`);
      }
      let body: unknown;
      if (e.body) {
        const parsed = e.body.safeParse(await request.json().catch(() => ({})));
        if (!parsed.success)
          throw new Problem('VALIDATION_FAILED', parsed.error.issues[0]?.message);
        body = parsed.data;
      }
      const query = Object.fromEntries(new URL(request.url).searchParams) as Record<string, string>;
      const out = await fn({
        user: user as MUser,
        params: params as Record<string, string>,
        query,
        body: body as z.output<NonNullable<E['body']>>,
      });
      return HttpResponse.json(e.response.parse(out) as never, { status: e.successStatus });
    } catch (err) {
      if (!(err instanceof Problem)) throw err;
      const def = ERROR_CODES[err.code];
      return HttpResponse.json(
        {
          type: 'about:blank',
          title: def.title,
          status: def.status,
          detail: err.message,
          code: err.code,
        },
        { status: def.status, headers: { 'Content-Type': 'application/problem+json' } },
      );
    }
  });
}

export const handlers = [
  route(
    ep.demoUsers,
    () =>
      users.map((u) => ({
        id: u.id,
        name: u.name,
        email: u.email,
        orgName: u.orgName,
        orgKind: 'company' as const,
        roles: u.roles.map((r) => r.role),
        can: u.can,
        cannot: u.cannot,
      })),
    false,
  ),
  route(
    ep.demoLogin,
    ({ body }) => {
      const u = users.find((x) => x.id === body.userId);
      if (!u) throw new Problem('NOT_FOUND');
      return { token: `mock.${u.id}`, expiresAt: iso(0, 3_600_000), user: meOf(u) };
    },
    false,
  ),
  route(
    ep.login,
    () => {
      throw new Problem('INVALID_CREDENTIALS');
    },
    false,
  ),
  route(ep.me, ({ user }) => meOf(user)),
  route(ep.health, () => ({ status: 'ok' as const }), false),
  route(ep.ready, () => ({ status: 'ok' as const }), false),

  route(ep.listWarehouses, ({ user }) =>
    warehouses
      .filter((w) => w.orgId === user.orgId)
      .map(({ id: i, code, name }) => ({ id: i, code, name })),
  ),
  route(ep.listItems, ({ user }) =>
    items.filter((i) => i.orgId === user.orgId).map((i) => itemOut(i, user)),
  ),
  route(ep.getItem, ({ user, params }) => {
    const item = itemOf(params.itemId ?? '', user);
    return {
      item: itemOut(item, user),
      lots: lots
        .filter((l) => l.itemId === item.id && l.onHand > 0)
        .map((l) => ({
          lotId: l.id,
          code: l.code,
          expiryDate: l.expiryDate,
          warehouseId: l.warehouseId,
          onHand: l.onHand,
          ...(seesCost(user) ? { value: money(l.onHand * item.avg) } : {}),
        })),
      reservations: reservations.filter((r) => r.itemId === item.id && r.status === 'active'),
    };
  }),
  route(ep.listStock, ({ user, query }) => {
    const rows = [...bal.entries()].flatMap(([k, b]) => {
      const [itemId = '', wh = ''] = k.split('|');
      const item = items.find((i) => i.id === itemId && i.orgId === user.orgId);
      const w = warehouses.find((x) => x.id === wh);
      if (!item || !w || (query.warehouseId && query.warehouseId !== wh)) return [];
      const available = b.onHand - b.reserved;
      const point = reorder.get(k) ?? 10;
      const low = available < point;
      if (query.lowOnly === 'true' && !low) return [];
      return [
        {
          itemId,
          sku: item.sku,
          itemName: item.name,
          unit: item.unit,
          warehouseId: wh,
          warehouseCode: w.code,
          onHand: b.onHand,
          reserved: b.reserved,
          available,
          reorderPoint: point,
          low,
          ...(seesCost(user) ? { avgCost: dec(item.avg), value: money(b.onHand * item.avg) } : {}),
        },
      ];
    });
    return rows.sort(
      (a, c) => a.sku.localeCompare(c.sku) || a.warehouseCode.localeCompare(c.warehouseCode),
    );
  }),
  route(ep.listLedger, ({ user, params, query }) => {
    const item = itemOf(params.itemId ?? '', user);
    const running = new Map<string, number>();
    const all = moves
      .filter((m) => m.itemId === item.id)
      .map((m) => {
        const r = (running.get(m.warehouseId) ?? 0) + m.qty;
        running.set(m.warehouseId, r);
        return { ...moveOut(m, user), runningBalance: r };
      })
      .filter((m) => !query.warehouseId || m.warehouseId === query.warehouseId)
      .reverse();
    const limit = Number(query.limit ?? 50);
    const start = query.cursor ? all.findIndex((m) => m.seq === query.cursor) + 1 : 0;
    const slice = all.slice(start, start + limit);
    const last = slice[slice.length - 1];
    return { items: slice, nextCursor: start + limit < all.length && last ? last.seq : null };
  }),

  route(ep.receive, ({ user, body }) => {
    assertScope(user, 'stock.receive', body.warehouseId);
    const item = itemOf(body.itemId, user);
    if (body.unitCostMinor !== undefined && !seesCost(user))
      throw new Problem('FIELD_NOT_WRITABLE', 'unitCostMinor is not writable for your role');
    if (item.lotTracked && !body.lot) throw new Problem('LOT_REQUIRED');
    if (!item.lotTracked && body.lot) throw new Problem('LOT_NOT_ALLOWED');
    if (body.lot && body.lot.expiryDate < day()) throw new Problem('LOT_EXPIRED');
    const cost = body.unitCostMinor ?? item.avg;
    const books = qtyOnBooks(item.id);
    item.avg = (books * item.avg + body.qty * cost) / (books + body.qty);
    const lot = body.lot
      ? findOrCreateLot(item.id, body.warehouseId, body.lot.code, body.lot.expiryDate)
      : null;
    const movement = addMove({
      itemId: item.id,
      warehouseId: body.warehouseId,
      lotId: lot?.id ?? null,
      type: 'receipt',
      qty: body.qty,
      unitCost: cost,
      referenceType: 'receipt',
      referenceId: null,
      note: null,
      createdBy: user.id,
    });
    return { movement: moveOut(movement, user), lotId: lot?.id ?? null };
  }),
  route(ep.issue, ({ user, body }) => {
    assertScope(user, 'stock.issue', body.warehouseId);
    const item = itemOf(body.itemId, user);
    const { picks, movements } = take(
      item,
      body.warehouseId,
      body.qty,
      'issue',
      'issue',
      null,
      user.id,
      {
        note: body.reference,
      },
    );
    return { picks, movements: movements.map((m) => moveOut(m, user)) };
  }),

  route(ep.listReservations, ({ query }) =>
    reservations.filter(
      (r) =>
        (!query.itemId || r.itemId === query.itemId) &&
        (!query.status || r.status === query.status),
    ),
  ),
  route(ep.reserve, ({ user, body }) => {
    assertScope(user, 'stock.reserve', body.warehouseId);
    itemOf(body.itemId, user);
    const b = balOf(body.itemId, body.warehouseId);
    if (b.onHand - b.reserved < body.qty) throw new Problem('INSUFFICIENT_STOCK');
    b.reserved += body.qty;
    const r = {
      id: nextId(),
      itemId: body.itemId,
      warehouseId: body.warehouseId,
      qty: body.qty,
      salesOrderRef: body.salesOrderRef,
      status: 'active' as const,
      createdBy: user.id,
      createdAt: iso(),
      closedAt: null,
    };
    reservations.push(r);
    return r;
  }),
  route(ep.fulfilReservation, ({ user, params }) => {
    const r = reservations.find((x) => x.id === params.id);
    if (!r) throw new Problem('NOT_FOUND');
    assertScope(user, 'stock.reserve', r.warehouseId);
    if (r.status !== 'active') throw new Problem('INVALID_TRANSITION');
    const item = itemOf(r.itemId, user);
    balOf(r.itemId, r.warehouseId).reserved -= r.qty;
    try {
      const { picks, movements } = take(
        item,
        r.warehouseId,
        r.qty,
        'issue',
        'reservation',
        r.id,
        user.id,
        {
          ignoreReserved: true,
        },
      );
      r.status = 'fulfilled';
      r.closedAt = iso();
      return { picks, movements: movements.map((m) => moveOut(m, user)) };
    } catch (e) {
      balOf(r.itemId, r.warehouseId).reserved += r.qty;
      throw e;
    }
  }),
  route(ep.releaseReservation, ({ user, params }) => {
    const r = reservations.find((x) => x.id === params.id);
    if (!r) throw new Problem('NOT_FOUND');
    assertScope(user, 'stock.reserve', r.warehouseId);
    if (r.status !== 'active') throw new Problem('INVALID_TRANSITION');
    balOf(r.itemId, r.warehouseId).reserved -= r.qty;
    r.status = 'released';
    r.closedAt = iso();
    return r;
  }),

  route(ep.listTransfers, ({ user, query }) =>
    transfers
      .filter(
        (t) =>
          (!query.status || t.status === query.status) &&
          items.some((i) => i.id === t.itemId && i.orgId === user.orgId),
      )
      .map((t) => transferOut(t, user)),
  ),
  route(ep.shipTransfer, ({ user, body }) => {
    assertScope(user, 'transfer.ship', body.fromWarehouseId);
    const item = itemOf(body.itemId, user);
    const t: MTransfer = {
      id: nextId(),
      itemId: item.id,
      fromWarehouseId: body.fromWarehouseId,
      toWarehouseId: body.toWarehouseId,
      qty: body.qty,
      status: 'shipped',
      createdBy: user.id,
      shippedAt: iso(),
      receivedAt: null,
      cancelledAt: null,
      closedBy: null,
      lots: [],
      unitCost: item.avg,
    };
    const { picks } = take(
      item,
      body.fromWarehouseId,
      body.qty,
      'transfer_out',
      'transfer',
      t.id,
      user.id,
    );
    t.lots = picks;
    transfers.push(t);
    return transferDetail(t, user);
  }),
  route(ep.receiveTransfer, ({ user, params }) => {
    const t = transfers.find((x) => x.id === params.id);
    if (!t) throw new Problem('NOT_FOUND');
    assertScope(user, 'transfer.receive', t.toWarehouseId);
    if (t.status !== 'shipped') throw new Problem('INVALID_TRANSITION');
    land(t, t.toWarehouseId, user.id);
    t.status = 'received';
    t.receivedAt = iso();
    t.closedBy = user.id;
    return transferDetail(t, user);
  }),
  route(ep.cancelTransfer, ({ user, params }) => {
    const t = transfers.find((x) => x.id === params.id);
    if (!t) throw new Problem('NOT_FOUND');
    assertScope(user, 'transfer.cancel', t.fromWarehouseId);
    if (t.status !== 'shipped') throw new Problem('INVALID_TRANSITION');
    land(t, t.fromWarehouseId, user.id);
    t.status = 'cancelled';
    t.cancelledAt = iso();
    t.closedBy = user.id;
    return transferDetail(t, user);
  }),

  route(ep.listAdjustments, ({ user, query }) =>
    adjustments
      .filter(
        (a) =>
          (!query.status || a.status === query.status) &&
          items.some((i) => i.id === a.itemId && i.orgId === user.orgId),
      )
      .map((a) => adjOut(a, user)),
  ),
  route(ep.requestAdjustment, ({ user, body }) => {
    assertScope(user, 'stock.adjust.request', body.warehouseId);
    const item = itemOf(body.itemId, user);
    if (item.lotTracked && !body.lotId) throw new Problem('LOT_REQUIRED');
    if (!item.lotTracked && body.lotId) throw new Problem('LOT_NOT_ALLOWED');
    const a: MAdjustment = {
      id: nextId(),
      itemId: item.id,
      warehouseId: body.warehouseId,
      lotId: body.lotId ?? null,
      qty: body.qty,
      reason: body.reason,
      value: Math.round(Math.abs(body.qty) * item.avg),
      status: 'pending_approval',
      requestedBy: user.id,
      decidedBy: null,
      requestedAt: iso(),
      decidedAt: null,
    };
    if (a.value <= THRESHOLD_MINOR) {
      applyAdjustment(a, user.id);
      a.status = 'posted';
    }
    adjustments.push(a);
    return adjOut(a, user);
  }),
  route(ep.approveAdjustment, ({ user, params }) => decide(user, params.id ?? '', true)),
  route(ep.rejectAdjustment, ({ user, params }) => decide(user, params.id ?? '', false)),

  route(ep.valuation, ({ user }) => {
    const per = warehouses
      .filter((w) => w.orgId === user.orgId)
      .map((w) => ({
        warehouseId: w.id,
        code: w.code,
        value: money(
          [...bal.entries()]
            .filter(([k]) => k.endsWith(`|${w.id}`))
            .reduce(
              (s, [k, b]) => s + b.onHand * (items.find((i) => k.startsWith(i.id))?.avg ?? 0),
              0,
            ),
        ),
      }));
    const inTransit = transfers
      .filter((t) => t.status === 'shipped')
      .reduce((s, t) => s + t.qty * t.unitCost, 0);
    const total = per.reduce((s, w) => s + w.value.amountMinor, 0) + Math.round(inTransit);
    return {
      currency: CUR,
      warehouses: per,
      inTransit: money(inTransit),
      total: money(total),
      asOf: iso(),
    };
  }),
  route(ep.integrity, () => ({ ok: true, checkedAt: iso(), mismatches: [] })),
  route(ep.race, ({ body }) => ({
    attempts: Array.from({ length: body.attempts }, (_, i) => {
      const ok = i < body.units;
      return {
        n: i + 1,
        ok,
        ...(ok ? {} : { code: 'INSUFFICIENT_STOCK' }),
        latencyMs: 8 + ((i * 37) % 41),
      };
    })
      .sort(() => Math.random() - 0.5)
      .map((a, i) => ({ ...a, n: i + 1 })),
    succeeded: Math.min(body.attempts, body.units),
    expected: Math.min(body.attempts, body.units),
  })),
];

/** Puts a shipped transfer's lots back into a warehouse (destination on receive, source on cancel). */
function land(t: MTransfer, wh: string, by: string): void {
  const item = items.find((i) => i.id === t.itemId);
  for (const p of t.lots) {
    const lot =
      p.lotCode && p.expiryDate ? findOrCreateLot(t.itemId, wh, p.lotCode, p.expiryDate) : null;
    addMove({
      itemId: t.itemId,
      warehouseId: wh,
      lotId: lot?.id ?? null,
      type: 'transfer_in',
      qty: p.qty,
      unitCost: item?.avg ?? 0,
      referenceType: 'transfer',
      referenceId: t.id,
      note: null,
      createdBy: by,
    });
  }
}

function decide(user: MUser, adjId: string, approve: boolean) {
  const a = adjustments.find((x) => x.id === adjId);
  if (!a) throw new Problem('NOT_FOUND');
  assertScope(user, 'stock.adjust.approve', a.warehouseId);
  if (a.status !== 'pending_approval') throw new Problem('INVALID_TRANSITION');
  if (a.requestedBy === user.id) throw new Problem('APPROVER_SAME_AS_REQUESTER');
  if (approve) applyAdjustment(a, user.id);
  a.status = approve ? 'approved' : 'rejected';
  a.decidedBy = user.id;
  a.decidedAt = iso();
  return adjOut(a, user);
}
