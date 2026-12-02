// Booking contention: ATTEMPTS concurrent one-room holds for the last rooms of one room type and night.
// Exactly min(ATTEMPTS, rooms left) holds must succeed (BKG-02); the rest get 409 NO_AVAILABILITY.
// Targets the Suite at Larkspur Quay, DAYS_OUT days ahead, as Bluefin's manager. Teardown cancels its holds.
import http from 'k6/http';
import { check, fail } from 'k6';
import { Counter, Gauge } from 'k6/metrics';

const BASE = __ENV.BASE_URL || 'http://host.docker.internal:4102';
const ATTEMPTS = Number(__ENV.ATTEMPTS || 100);
const PROPERTY = __ENV.PROPERTY_CODE || 'LQ';
const ROOM = new RegExp(__ENV.ROOM_TYPE || 'suite', 'i');
const DAYS_OUT = Number(__ENV.DAYS_OUT || 45);
const EMAIL = __ENV.USER_EMAIL || 'maya@bluefin.example';
const PASSWORD = __ENV.USER_PASSWORD || 'demo-pass-2026';
const RUN = `${Date.now()}`;
const GUEST = `k6-${RUN}`;

const successes = new Counter('successes');
const rejected = new Counter('rejected');
const unexpected = new Counter('unexpected');
const expectedG = new Gauge('expected');

http.setResponseCallback(http.expectedStatuses(201, 409));

export const options = {
  scenarios: {
    contention: {
      executor: 'shared-iterations',
      vus: Math.min(ATTEMPTS, 100),
      iterations: ATTEMPTS,
      maxDuration: '1m',
    },
  },
  thresholds: {
    unexpected: ['count==0'],
    http_req_duration: ['p(95)<3000'],
  },
};

const iso = (offset) => new Date(Date.now() + offset * 86400000).toISOString().slice(0, 10);
const hdr = (token, key) => ({
  headers: {
    'Content-Type': 'application/json',
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
    ...(key ? { 'Idempotency-Key': key } : {}),
  },
});

function roomsLeft(token, d) {
  const url = `${BASE}/availability?propertyId=${d.propertyId}&checkIn=${d.checkIn}&checkOut=${d.checkOut}&rooms=1`;
  const res = http.get(url, hdr(token));
  if (res.status !== 200) fail(`availability failed: ${res.status} ${res.body}`);
  const opt = res
    .json('options')
    .find((o) => o.roomTypeId === d.roomTypeId && o.ratePlanId === d.ratePlanId);
  return opt ? opt.roomsLeft : 0;
}

export function setup() {
  const login = http.post(
    `${BASE}/auth/login`,
    JSON.stringify({ email: EMAIL, password: PASSWORD }),
    hdr(),
  );
  if (login.status !== 200) fail(`login failed: ${login.status} ${login.body}`);
  const token = login.json('token');
  const prop = http
    .get(`${BASE}/properties`, hdr(token))
    .json()
    .find((p) => p.code === PROPERTY);
  if (!prop) fail(`property ${PROPERTY} not visible to ${EMAIL}`);
  const checkIn = iso(DAYS_OUT);
  const checkOut = iso(DAYS_OUT + 1);
  const url = `${BASE}/availability?propertyId=${prop.id}&checkIn=${checkIn}&checkOut=${checkOut}&rooms=1`;
  const opts = http.get(url, hdr(token)).json('options') || [];
  const opt = opts.find((o) => ROOM.test(o.roomTypeName) && o.ratePlanCode === 'BAR' && o.bookable);
  if (!opt) fail('no bookable BAR option for the target room type; reset the demo data');
  const d = {
    token,
    propertyId: prop.id,
    roomTypeId: opt.roomTypeId,
    ratePlanId: opt.ratePlanId,
    checkIn,
    checkOut,
  };
  return { ...d, roomsLeft: opt.roomsLeft, expected: Math.min(ATTEMPTS, opt.roomsLeft) };
}

export default function (d) {
  expectedG.add(d.expected);
  const key = `k6-bkg-${RUN}-${__VU}-${__ITER}`;
  const body = JSON.stringify({
    propertyId: d.propertyId,
    roomTypeId: d.roomTypeId,
    ratePlanId: d.ratePlanId,
    checkIn: d.checkIn,
    checkOut: d.checkOut,
    rooms: 1,
    guestName: GUEST,
  });
  const res = http.post(`${BASE}/bookings`, body, hdr(d.token, key));
  if (res.status === 201) {
    successes.add(1);
    const replay = http.post(`${BASE}/bookings`, body, hdr(d.token, key));
    const ok = check(replay, {
      'replay returns the same booking': (r) =>
        r.status === 201 &&
        r.json('id') === res.json('id') &&
        r.headers['Idempotent-Replayed'] === 'true',
    });
    if (!ok) unexpected.add(1);
  } else if (res.status === 409) {
    rejected.add(1);
  } else {
    unexpected.add(1);
  }
}

export function teardown(d) {
  // Held rooms are gone from availability: rooms left must equal start minus successes.
  const left = roomsLeft(d.token, d);
  const want = d.roomsLeft - d.expected;
  console.log(`rooms left after=${left}, expected=${want}`);
  if (left !== want) console.error('RESULT: FAIL (availability does not match the holds taken)');
  const list = http.get(`${BASE}/bookings?status=held&limit=100`, hdr(d.token)).json('items') || [];
  let cancelled = 0;
  for (const b of list) {
    if (b.guestName !== GUEST) continue;
    const r = http.post(
      `${BASE}/bookings/${b.id}/cancel`,
      '{}',
      hdr(d.token, `k6-cancel-${RUN}-${b.id}`),
    );
    if (r.status === 200) cancelled++;
  }
  console.log(`cancelled ${cancelled} k6 holds`);
}

export function handleSummary(data) {
  const n = (m) => (data.metrics[m] ? data.metrics[m].values.count : 0);
  const expected = data.metrics.expected ? data.metrics.expected.values.value : -1;
  const pass = n('successes') === expected && n('unexpected') === 0;
  const p95 = data.metrics.http_req_duration.values['p(95)'].toFixed(0);
  const text = [
    '',
    `Booking contention on ${PROPERTY} / ${ROOM}: ${ATTEMPTS} attempts`,
    `  successes: ${n('successes')} (expected ${expected})`,
    `  rejected (409): ${n('rejected')}`,
    `  unexpected: ${n('unexpected')}`,
    `  p95 latency: ${p95} ms`,
    `RESULT: ${pass ? 'PASS' : 'FAIL'}`,
    '',
  ].join('\n');
  return { stdout: text };
}
