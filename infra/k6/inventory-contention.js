// Inventory contention: ATTEMPTS concurrent 1-unit issues against the last KEEP units of one item.
// Exactly min(ATTEMPTS, KEEP) must succeed (INV-01); the rest get 409 INSUFFICIENT_STOCK.
// Destructive on the target (drains the SKU); run against local or demo, then reset the demo data.
import http from 'k6/http';
import { check, fail } from 'k6';
import { Counter } from 'k6/metrics';

const BASE = __ENV.BASE_URL || 'http://host.docker.internal:4101';
const ATTEMPTS = Number(__ENV.ATTEMPTS || 100);
const KEEP = Number(__ENV.KEEP || 20);
const SKU = __ENV.SKU || 'CTN-M';
const WH = __ENV.WAREHOUSE || 'AMS';
const EMAIL = __ENV.USER_EMAIL || 'carl@kestrel.example';
const PASSWORD = __ENV.USER_PASSWORD || 'demo-pass-2026';
const RUN = `${Date.now()}`;

const successes = new Counter('successes');
const rejected = new Counter('rejected');
const unexpected = new Counter('unexpected');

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
    http_req_duration: ['p(95)<2000'],
  },
};

const hdr = (token, key) => ({
  headers: {
    'Content-Type': 'application/json',
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
    ...(key ? { 'Idempotency-Key': key } : {}),
  },
});

function stockRow(token, warehouseId) {
  const rows = http.get(`${BASE}/stock?warehouseId=${warehouseId}`, hdr(token)).json();
  const row = rows.find((r) => r.sku === SKU);
  if (!row) fail(`SKU ${SKU} not found in ${WH}`);
  return row;
}

export function setup() {
  const login = http.post(
    `${BASE}/auth/login`,
    JSON.stringify({ email: EMAIL, password: PASSWORD }),
    hdr(),
  );
  if (login.status !== 200) fail(`login failed: ${login.status} ${login.body}`);
  const token = login.json('token');
  const wh = http
    .get(`${BASE}/warehouses`, hdr(token))
    .json()
    .find((w) => w.code === WH);
  if (!wh) fail(`warehouse ${WH} not found`);
  const row = stockRow(token, wh.id);
  // Drain to exactly KEEP available units with one big issue.
  const drain = row.available - KEEP;
  if (drain < 0)
    fail(`only ${row.available} available, need at least KEEP=${KEEP}; reset the demo data`);
  if (drain > 0) {
    const body = JSON.stringify({
      itemId: row.itemId,
      warehouseId: wh.id,
      qty: drain,
      reference: 'k6-drain',
    });
    const r = http.post(`${BASE}/issues`, body, hdr(token, `k6-drain-${RUN}`));
    if (r.status !== 201) fail(`drain failed: ${r.status} ${r.body}`);
  }
  return { token, itemId: row.itemId, warehouseId: wh.id };
}

export default function (d) {
  const key = `k6-inv-${RUN}-${__VU}-${__ITER}`;
  const body = JSON.stringify({
    itemId: d.itemId,
    warehouseId: d.warehouseId,
    qty: 1,
    reference: 'k6-contention',
  });
  const res = http.post(`${BASE}/issues`, body, hdr(d.token, key));
  if (res.status === 201) {
    successes.add(1);
    // Same key again: must replay the stored response, never post a second movement.
    const replay = http.post(`${BASE}/issues`, body, hdr(d.token, key));
    const ok = check(replay, {
      'replay is 201 + Idempotent-Replayed': (r) =>
        r.status === 201 && r.headers['Idempotent-Replayed'] === 'true',
    });
    if (!ok) unexpected.add(1);
  } else if (res.status === 409) {
    rejected.add(1);
  } else {
    unexpected.add(1);
  }
}

export function teardown(d) {
  // Replays must not have issued twice: available = KEEP - successes = max(KEEP - ATTEMPTS, 0).
  const row = stockRow(d.token, d.warehouseId);
  const want = Math.max(KEEP - ATTEMPTS, 0);
  console.log(`final available=${row.available}, expected=${want}`);
  if (row.available !== want)
    console.error('RESULT: FAIL (stock does not match the ledger arithmetic)');
}

export function handleSummary(data) {
  const n = (m) => (data.metrics[m] ? data.metrics[m].values.count : 0);
  const expected = Math.min(ATTEMPTS, KEEP);
  const pass = n('successes') === expected && n('unexpected') === 0;
  const p95 = data.metrics.http_req_duration.values['p(95)'].toFixed(0);
  const text = [
    '',
    `Inventory contention on ${SKU}@${WH}: ${ATTEMPTS} attempts for ${KEEP} units`,
    `  successes: ${n('successes')} (expected ${expected})`,
    `  rejected (409): ${n('rejected')}`,
    `  unexpected: ${n('unexpected')}`,
    `  p95 latency: ${p95} ms`,
    `RESULT: ${pass ? 'PASS' : 'FAIL'}`,
    '',
  ].join('\n');
  return { stdout: text };
}
