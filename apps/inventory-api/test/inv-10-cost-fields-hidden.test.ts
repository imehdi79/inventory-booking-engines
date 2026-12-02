import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp, type TestApp } from './helpers/app.js';
import { createTestDb, type TestDb } from './helpers/db.js';
import { createWorld, services, type World } from './helpers/world.js';

const COST_KEYS = ['avgCost', 'unitCost', 'value'];
/** True when a cost key appears anywhere in the JSON value. */
const hasCostKey = (v: unknown): boolean =>
  Array.isArray(v)
    ? v.some(hasCostKey)
    : v !== null && typeof v === 'object'
      ? Object.entries(v).some(([k, x]) => COST_KEYS.includes(k) || hasCostKey(x))
      : false;

describe('INV-10 cost fields hidden', () => {
  let db: TestDb;
  let w: World;
  let api: TestApp;
  beforeAll(async () => {
    db = await createTestDb();
    w = await createWorld(db);
    api = await createApp(db);
    const admin = w.actor();
    await w.tx(admin, async (tx) => {
      await services.stock.receive(tx, admin, {
        itemId: w.plain,
        warehouseId: w.whA,
        qty: 50,
        unitCostMinor: 500,
      });
      await services.transfers.ship(tx, admin, {
        itemId: w.plain,
        fromWarehouseId: w.whA,
        toWarehouseId: w.whB,
        qty: 5,
      });
      await services.adjustments.request(tx, admin, {
        itemId: w.plain,
        warehouseId: w.whA,
        qty: -1,
        reason: 'count',
      });
    });
  });
  afterAll(async () => {
    await api.close();
    await db.close();
  });

  const paths = (itemId: string) => [
    '/items',
    `/items/${itemId}`,
    '/stock',
    `/items/${itemId}/ledger`,
    '/transfers',
    '/adjustments',
  ];

  it.each(['clerk', 'sales'])('INV-10 %s never receives a cost key', async (role) => {
    const token = await api.token(randomUUID(), w.orgId, [
      { role, scope: role === 'clerk' ? { type: 'warehouse', id: w.whA } : null },
    ]);
    for (const p of paths(w.plain)) {
      const res = await api.http().get(p).set('Authorization', `Bearer ${token}`);
      expect(res.status, p).toBe(200);
      expect(hasCostKey(res.body), p).toBe(false);
    }
  });

  it.each(['admin', 'warehouse_manager', 'auditor'])('INV-10 %s sees costs', async (role) => {
    const token = await api.token(randomUUID(), w.orgId, [{ role, scope: null }]);
    const res = await api.http().get('/stock').set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(200);
    const first = (res.body as { avgCost?: string; value?: { currency: string } }[])[0];
    expect(first?.avgCost).toMatch(/^\d+\.\d{6}$/);
    expect(first?.value?.currency).toBe('EUR');
  });

  it('INV-10 a clerk receipt result carries no cost either', async () => {
    const token = await api.token(randomUUID(), w.orgId, [
      { role: 'clerk', scope: { type: 'warehouse', id: w.whA } },
    ]);
    const res = await api
      .http()
      .post('/receipts')
      .set('Authorization', `Bearer ${token}`)
      .set('Idempotency-Key', randomUUID())
      .send({ itemId: w.plain, warehouseId: w.whA, qty: 3 });
    expect(res.status).toBe(201);
    expect(hasCostKey(res.body)).toBe(false);
  });
});
