import { delay, http, HttpResponse } from 'msw';
import type { z } from 'zod';
import {
  bookingEndpoints,
  ERROR_CODES,
  problemTypeUri,
  type ErrorCode,
  type EndpointDef,
} from '@repo/contracts';
import {
  allotOf,
  applyAri,
  bookings,
  cancelBooking,
  cellFor,
  channel,
  channelView,
  confirmBooking,
  CONTRACTS,
  createHold,
  evaluate,
  iso,
  orgById,
  PLANS,
  Problem,
  propOf,
  pushChannel,
  quoteFor,
  range,
  ROOM_TYPES,
  setAllot,
  sees,
  shapeMoney,
  toMe,
  touch,
  todayOf,
  uid,
  USERS,
  usageOf,
  type BookingRec,
  type ContractRec,
  type MockUser,
} from './engine';

type Ep = typeof bookingEndpoints;
type K = keyof Ep;
type Q<N extends K> = z.output<NonNullable<Ep[N]['query']>>;
type B<N extends K> = z.output<NonNullable<Ep[N]['body']>>;

interface Ctx<N extends K> {
  user: MockUser;
  params: Record<string, string>;
  query: Q<N>;
  body: B<N>;
}

const replay = new Map<
  string,
  { fingerprint: string; status: number; body: Record<string, unknown> }
>();

function problem(code: string, detail: string, extra: Record<string, unknown> = {}): Response {
  const def = ERROR_CODES[code as ErrorCode];
  const status = def.status;
  return HttpResponse.json(
    { type: problemTypeUri(code as ErrorCode), title: def.title, status, detail, code, ...extra },
    { status, headers: { 'Content-Type': 'application/problem+json' } },
  );
}

function userFrom(request: Request): MockUser {
  const token = request.headers.get('Authorization')?.replace('Bearer ', '') ?? '';
  const user = USERS.find((x) => `mock.${x.id}` === token);
  if (!user) throw new Problem('UNAUTHENTICATED', 'Log in first.');
  return user;
}

function route<N extends K>(name: N, fn: (c: Ctx<N>) => unknown): ReturnType<typeof http.get> {
  const def: EndpointDef = bookingEndpoints[name];
  const method = def.method === 'GET' ? http.get : http.post;
  return method(`*${def.path}`, async ({ request, params }) => {
    try {
      await delay(60);
      const isPublic = def.permission === 'public';
      const user = isPublic ? (USERS[0] as MockUser) : userFrom(request);
      if (!isPublic && def.permission !== 'authenticated') {
        if (!toMe(user).permissions.includes(def.permission)) {
          throw new Problem('FORBIDDEN', `Missing permission ${def.permission}.`);
        }
      }
      let query: unknown = Object.fromEntries(new URL(request.url).searchParams);
      if (def.query) {
        const r = def.query.safeParse(query);
        if (!r.success) throw fieldErrors(r.error);
        query = r.data;
      }
      let body: unknown;
      let text = '';
      if (def.method === 'POST') {
        text = await request.text();
        body = text ? (JSON.parse(text) as unknown) : {};
        if (def.body) {
          const r = def.body.safeParse(body);
          if (!r.success) throw fieldErrors(r.error);
          body = r.data;
        }
      }
      const idemKey = request.headers.get('Idempotency-Key');
      const replayKey = `${user.org.id}|${idemKey ?? ''}`;
      if (def.idempotent) {
        if (!idemKey)
          throw new Problem('IDEMPOTENCY_KEY_REQUIRED', 'Send an Idempotency-Key header.');
        const stored = replay.get(replayKey);
        const fingerprint = `${def.path}|${request.url}|${text}`;
        if (stored) {
          if (stored.fingerprint !== fingerprint) {
            throw new Problem('IDEMPOTENCY_KEY_REUSED', 'Key reused with a different request.');
          }
          return HttpResponse.json(stored.body, { status: stored.status });
        }
      }
      const out = ((await fn({
        user,
        params: params as Record<string, string>,
        query: query as Q<N>,
        body: body as B<N>,
      })) ?? {}) as Record<string, unknown>;
      if (def.idempotent && idemKey) {
        replay.set(replayKey, {
          fingerprint: `${def.path}|${request.url}|${text}`,
          status: def.successStatus,
          body: out,
        });
      }
      return HttpResponse.json(out, { status: def.successStatus });
    } catch (e) {
      if (e instanceof Problem) return problem(e.code, e.detail, e.extra);
      throw e;
    }
  });
}

function fieldErrors(err: z.ZodError): Problem {
  return new Problem('VALIDATION_FAILED', 'The request did not match the schema.', {
    errors: err.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
  });
}

// ---------- visibility helpers ----------

const contractsOf = (user: MockUser): ContractRec[] =>
  CONTRACTS.filter((c) => (user.org.kind === 'agency' ? c.agencyOrg : c.hotelOrg) === user.org.id);

function visibleProperty(user: MockUser, id: string) {
  const p = propOf(id);
  if (!p) return undefined;
  if (user.org.kind === 'hotel_group') return p.org === user.org.id ? p : undefined;
  return contractsOf(user).some((c) => c.propertyId === id) ? p : undefined;
}
const mustProperty = (user: MockUser, id: string) => {
  const p = visibleProperty(user, id);
  if (!p) throw new Problem('NOT_FOUND', 'Property not found.');
  return p;
};
const contractFor = (user: MockUser, propertyId: string): ContractRec | null =>
  user.org.kind === 'agency'
    ? (contractsOf(user).find((c) => c.propertyId === propertyId) ?? null)
    : null;

function visibleBooking(user: MockUser, id: string): BookingRec {
  const b = bookings.find((x) => x.id === id);
  const own = b && (user.org.kind === 'agency' ? b.agencyOrgId : b.hotelOrgId) === user.org.id;
  if (!b || !own) throw new Problem('NOT_FOUND', 'Booking not found.');
  return touch(b);
}

function toBooking(user: MockUser, b: BookingRec) {
  const q = b.penalty;
  return {
    id: b.id,
    ref: b.ref,
    hotelOrgId: b.hotelOrgId,
    agencyOrgId: b.agencyOrgId,
    propertyId: b.propertyId,
    roomTypeId: b.roomTypeId,
    ratePlanId: b.ratePlanId,
    contractId: b.contractId,
    checkIn: b.checkIn,
    checkOut: b.checkOut,
    rooms: b.rooms,
    guestName: b.guestName,
    status: b.status,
    holdExpiresAt: iso(b.holdExpiresAt),
    currency: 'EUR',
    ...shapeMoney(user, b.totals, 'Total'),
    ...(q
      ? {
          ...(sees(user, 'net') ? { penaltyNet: { amountMinor: q.net, currency: 'EUR' } } : {}),
          ...(sees(user, 'sell') ? { penaltySell: { amountMinor: q.sell, currency: 'EUR' } } : {}),
        }
      : {}),
    paymentChargeId: b.chargeId,
    createdBy: b.createdBy,
    createdAt: iso(b.createdAt),
    confirmedAt: b.confirmedAt ? iso(b.confirmedAt) : null,
    cancelledAt: b.cancelledAt ? iso(b.cancelledAt) : null,
    expiredAt: b.expiredAt ? iso(b.expiredAt) : null,
  };
}

function page<T>(items: T[], cursor: string | undefined, limit: number) {
  const start = cursor ? Number(atob(cursor)) || 0 : 0;
  const slice = items.slice(start, start + limit);
  const end = start + limit;
  return { items: slice, nextCursor: end < items.length ? btoa(String(end)) : null };
}

// ---------- handlers ----------

export const handlers = [
  route('login', ({ body }) => {
    const user = USERS.find((x) => x.email === body.email);
    if (!user || body.password !== 'demo-pass-2026') {
      throw new Problem('INVALID_CREDENTIALS', 'Wrong email or password.');
    }
    return { token: `mock.${user.id}`, expiresAt: iso(Date.now() + 3_600_000), user: toMe(user) };
  }),
  route('demoUsers', () =>
    USERS.map((x) => ({
      id: x.id,
      name: x.name,
      email: x.email,
      orgName: x.org.name,
      orgKind: x.org.kind,
      roles: [x.role],
      can: x.can,
      cannot: x.cannot,
    })),
  ),
  route('demoLogin', ({ body }) => {
    const user = USERS.find((x) => x.id === body.userId);
    if (!user) throw new Problem('NOT_FOUND', 'No such demo user.');
    return { token: `mock.${user.id}`, expiresAt: iso(Date.now() + 3_600_000), user: toMe(user) };
  }),
  route('me', ({ user }) => toMe(user)),
  route('health', () => ({ status: 'ok' })),
  route('ready', () => ({ status: 'ok' })),
  route('listProperties', ({ user }) =>
    [uid(21), uid(22), uid(23)]
      .map((id) => visibleProperty(user, id))
      .filter((p) => p !== undefined)
      .map((p) => ({ id: p.id, code: p.code, name: p.name, timeZone: p.tz, currency: 'EUR' })),
  ),
  route('getProperty', ({ user, params }) => {
    const p = mustProperty(user, params.id ?? '');
    return {
      property: { id: p.id, code: p.code, name: p.name, timeZone: p.tz, currency: 'EUR' },
      roomTypes: ROOM_TYPES.filter((r) => r.propertyId === p.id).map((r) => ({
        id: r.id,
        propertyId: p.id,
        code: r.code,
        name: r.name,
        maxOccupancy: 3,
      })),
      ratePlans: PLANS.filter((r) => r.propertyId === p.id).map((r) => ({
        id: r.id,
        propertyId: p.id,
        code: r.code,
        name: r.name,
        cancellationPolicy: r.policy,
        parentRatePlanId: r.parent,
        derivedAdjustmentBps: r.adjust,
      })),
    };
  }),
  route('getAri', ({ user, query }) => {
    const p = mustProperty(user, query.propertyId);
    const roomTypes = ROOM_TYPES.filter((r) => r.propertyId === p.id);
    const bar = PLANS.find((x) => x.propertyId === p.id && x.parent === null);
    const cells = roomTypes.flatMap((r) =>
      range(query.from, query.to).map((night) => {
        const c = cellFor(r, night);
        return {
          roomTypeId: r.id,
          ratePlanId: bar?.id ?? '',
          night,
          total: c.total,
          allotted: c.allotted,
          freeSold: c.freeSold,
          freeHeld: c.freeHeld,
          stopSell: c.stopSell,
          ...(sees(user, 'price') ? { price: { amountMinor: c.price, currency: 'EUR' } } : {}),
          minLos: c.minLos,
          cta: c.cta,
          ctd: c.ctd,
        };
      }),
    );
    return {
      roomTypes: roomTypes.map((r) => ({
        id: r.id,
        propertyId: p.id,
        code: r.code,
        name: r.name,
        maxOccupancy: 3,
      })),
      ratePlans: PLANS.filter((x) => x.propertyId === p.id).map((x) => ({
        id: x.id,
        propertyId: p.id,
        code: x.code,
        name: x.name,
        cancellationPolicy: x.policy,
        parentRatePlanId: x.parent,
        derivedAdjustmentBps: x.adjust,
      })),
      cells,
    };
  }),
  route('updateAri', ({ user, body }) => {
    mustProperty(user, body.propertyId);
    const r = ROOM_TYPES.find((x) => x.id === body.roomTypeId && x.propertyId === body.propertyId);
    if (!r) throw new Problem('NOT_FOUND', 'Room type not found.');
    const plan = PLANS.find((x) => x.id === body.ratePlanId);
    if (plan?.parent)
      throw new Problem('DERIVED_RATE_PLAN_READ_ONLY', 'Derived plans store a rule, not prices.');
    const { priceMinor, ...rest } = body.set;
    const n = applyAri(r, body.from, body.to, body.weekdays, {
      ...rest,
      ...(priceMinor === undefined ? {} : { price: priceMinor }),
    });
    pushChannel(user.org.id, 'ari.updated');
    return { nightsChanged: n };
  }),
  route('listContracts', ({ user }) =>
    contractsOf(user).map((c) => ({
      id: c.id,
      hotelOrgId: c.hotelOrg,
      agencyOrgId: c.agencyOrg,
      ...(user.org.kind === 'agency'
        ? { propertyName: propOf(c.propertyId)?.name }
        : { agencyName: orgById(c.agencyOrg)?.name }),
      propertyId: c.propertyId,
      ...(sees(user, 'price') ? { discountBps: c.discountBps } : {}),
      allowsFreeSale: c.freeSale,
      releaseDays: c.releaseDays,
      createdAt: iso(Date.now() - 90 * 86_400_000),
    })),
  ),
  route('getAllotments', ({ user, params, query }) =>
    allotmentGrid(user, params.id ?? '', query.from, query.to),
  ),
  route('setAllotments', ({ user, params, body }) => {
    const c = contractsOf(user).find((x) => x.id === params.id);
    const r = ROOM_TYPES.find(
      (x) => x.id === body.roomTypeId && c && x.propertyId === c.propertyId,
    );
    if (!c || !r) throw new Problem('NOT_FOUND', 'Contract or room type not found.');
    setAllot(c, r, body.from, body.to, body.rooms);
    return allotmentGrid(user, c.id, body.from, body.to);
  }),
  route('searchAvailability', ({ user, query }) => {
    const p = mustProperty(user, query.propertyId);
    const contract = contractFor(user, p.id);
    const options = ROOM_TYPES.filter((r) => r.propertyId === p.id).flatMap((r) =>
      PLANS.filter((x) => x.propertyId === p.id).map((plan) => {
        const ev = evaluate(
          r,
          plan,
          query.checkIn,
          query.checkOut,
          query.rooms,
          contract,
          user.org.markupBps,
        );
        return {
          roomTypeId: r.id,
          roomTypeName: r.name,
          ratePlanId: plan.id,
          ratePlanCode: plan.code,
          cancellationPolicy: plan.policy,
          bookable: ev.reasons.length === 0,
          reasons: ev.reasons,
          roomsLeft: ev.roomsLeft,
          nights: ev.nights.map((n) => ({ night: n.night, ...shapeMoney(user, n, '') })),
          ...shapeMoney(user, ev.totals, 'Total'),
        };
      }),
    );
    return { options };
  }),
  route('hold', ({ user, body }) => {
    if (user.org.kind !== 'agency')
      throw new Problem('FORBIDDEN', 'Hotels do not create bookings.');
    const c = contractFor(user, body.propertyId);
    if (!c) throw new Problem('NOT_FOUND', 'Property not found.');
    return toBooking(user, createHold(user, body, c));
  }),
  route('confirm', ({ user, params, body }) => {
    const b = visibleBooking(user, params.id ?? '');
    return toBooking(user, confirmBooking(b, body.paymentToken, user.id));
  }),
  route('cancellationQuote', ({ user, params }) => {
    const b = visibleBooking(user, params.id ?? '');
    const q = quoteFor(b);
    return {
      ...(sees(user, 'net') ? { penaltyNet: { amountMinor: q.net, currency: 'EUR' } } : {}),
      ...(sees(user, 'sell') ? { penaltySell: { amountMinor: q.sell, currency: 'EUR' } } : {}),
      free: q.free,
      policy: q.policy,
      localDate: q.localDate,
    };
  }),
  route('cancel', ({ user, params }) =>
    toBooking(user, cancelBooking(visibleBooking(user, params.id ?? ''), user.id)),
  ),
  route('listBookings', ({ user, query }) => {
    const rows = bookings
      .filter((b) => (user.org.kind === 'agency' ? b.agencyOrgId : b.hotelOrgId) === user.org.id)
      .map(touch)
      .filter((b) => (query.status ? b.status === query.status : true))
      .filter((b) => (query.propertyId ? b.propertyId === query.propertyId : true))
      .sort((a, b) => b.createdAt - a.createdAt)
      .map((b) => ({
        id: b.id,
        ref: b.ref,
        propertyId: b.propertyId,
        propertyName: propOf(b.propertyId)?.name ?? '',
        ...(user.org.kind === 'hotel_group' ? { agencyName: orgById(b.agencyOrgId)?.name } : {}),
        roomTypeId: b.roomTypeId,
        ratePlanId: b.ratePlanId,
        checkIn: b.checkIn,
        checkOut: b.checkOut,
        rooms: b.rooms,
        guestName: b.guestName,
        status: b.status,
        holdExpiresAt: iso(b.holdExpiresAt),
        currency: 'EUR',
        ...shapeMoney(user, b.totals, 'Total'),
        createdAt: iso(b.createdAt),
      }));
    return page(rows, query.cursor, query.limit);
  }),
  route('getBooking', ({ user, params }) => {
    const b = visibleBooking(user, params.id ?? '');
    return {
      booking: toBooking(user, b),
      nights: b.nights.map((n) => ({
        night: n.night,
        source: n.source,
        ...shapeMoney(user, n.a, ''),
      })),
      events: b.events,
    };
  }),
  route('listChannelEvents', ({ user, query }) => {
    const rows = channel
      .filter((c) => c.orgId === user.org.id)
      .map((c) => channelView(c))
      .reverse()
      .filter((e) => (query.status ? e.status === query.status : true));
    return page(rows, query.cursor, query.limit);
  }),
  route('mockChannelInbox', () => ({ received: true, duplicate: false })),
  route('race', ({ body }) => {
    const winners = new Set<number>();
    while (winners.size < Math.min(body.attempts, body.rooms)) {
      winners.add(Math.floor(Math.random() * body.attempts));
    }
    const attempts = Array.from({ length: body.attempts }, (_, i) => ({
      n: i + 1,
      ok: winners.has(i),
      ...(winners.has(i) ? {} : { code: 'NO_AVAILABILITY' }),
      latencyMs: 8 + Math.random() * 50,
    }));
    return { attempts, succeeded: winners.size, expected: Math.min(body.attempts, body.rooms) };
  }),
];

function allotmentGrid(user: MockUser, contractId: string, from: string, to: string) {
  const c = contractsOf(user).find((x) => x.id === contractId);
  if (!c) throw new Problem('NOT_FOUND', 'Contract not found.');
  const today = todayOf(c.propertyId);
  const rows = ROOM_TYPES.filter((r) => r.propertyId === c.propertyId).flatMap((r) =>
    range(from, to).flatMap((night) => {
      const allotted = allotOf(c, r, night);
      if (allotted === 0) return [];
      const u = usageOf(c, r, night);
      const days = Math.round((Date.parse(night) - Date.parse(today)) / 86_400_000);
      return [
        {
          roomTypeId: r.id,
          night,
          allotted,
          sold: u.sold,
          held: u.held,
          released: days <= c.releaseDays,
        },
      ];
    }),
  );
  return { rows };
}
