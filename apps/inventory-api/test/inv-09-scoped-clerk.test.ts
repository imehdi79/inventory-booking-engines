import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp, type TestApp } from './helpers/app.js';
import { createTestDb, type TestDb } from './helpers/db.js';
import { createWorld, services, type World } from './helpers/world.js';

describe('INV-09 scoped clerk', () => {
  let db: TestDb;
  let w: World;
  let api: TestApp;
  let clerk: string;
  let transferToB: string;
  beforeAll(async () => {
    db = await createTestDb();
    w = await createWorld(db);
    api = await createApp(db);
    clerk = await api.token(randomUUID(), w.orgId, [
      { role: 'clerk', scope: { type: 'warehouse', id: w.whA } },
    ]);
    const a = w.actor();
    await w.tx(a, async (tx) => {
      await services.stock.receive(tx, a, {
        itemId: w.plain,
        warehouseId: w.whA,
        qty: 50,
        unitCostMinor: 5,
      });
      await services.stock.receive(tx, a, {
        itemId: w.plain,
        warehouseId: w.whB,
        qty: 50,
        unitCostMinor: 5,
      });
    });
    transferToB = (
      await w.tx(a, (tx) =>
        services.transfers.ship(tx, a, {
          itemId: w.plain,
          fromWarehouseId: w.whA,
          toWarehouseId: w.whB,
          qty: 1,
        }),
      )
    ).transfer.id;
  });
  afterAll(async () => {
    await api.close();
    await db.close();
  });

  const post = (path: string, body: object) =>
    api
      .http()
      .post(path)
      .set('Authorization', `Bearer ${clerk}`)
      .set('Idempotency-Key', randomUUID())
      .send(body);

  it('INV-09 a clerk scoped to A can receive and issue in A', async () => {
    expect((await post('/receipts', { itemId: w.plain, warehouseId: w.whA, qty: 2 })).status).toBe(
      201,
    );
    expect((await post('/issues', { itemId: w.plain, warehouseId: w.whA, qty: 1 })).status).toBe(
      201,
    );
  });

  it('INV-09 the same clerk gets 403 FORBIDDEN for B, and no movement is written', async () => {
    const before = Number(
      (await db.owner.query<{ n: string }>('select count(*) as n from stock_movements')).rows[0]?.n,
    );
    for (const [path, body] of [
      ['/receipts', { itemId: w.plain, warehouseId: w.whB, qty: 2 }],
      ['/issues', { itemId: w.plain, warehouseId: w.whB, qty: 1 }],
      ['/adjustments', { itemId: w.plain, warehouseId: w.whB, qty: -1, reason: 'x' }],
      ['/transfers', { itemId: w.plain, fromWarehouseId: w.whB, toWarehouseId: w.whA, qty: 1 }],
    ] as const) {
      const res = await post(path, body);
      expect(res.status, path).toBe(403);
      expect(res.body).toMatchObject({ status: 403 });
      expect(String((res.body as { type: string }).type)).toContain('#forbidden');
    }
    const after = Number(
      (await db.owner.query<{ n: string }>('select count(*) as n from stock_movements')).rows[0]?.n,
    );
    expect(after).toBe(before);
  });

  it('INV-09 scope is also checked through resolvers: receiving a transfer into B is 403', async () => {
    const res = await post(`/transfers/${transferToB}/receive`, {});
    expect(res.status).toBe(403);
  });

  it('INV-09 reads are org-wide (A-04)', async () => {
    const res = await api.http().get('/stock').set('Authorization', `Bearer ${clerk}`);
    expect(res.status).toBe(200);
    expect(new Set((res.body as { warehouseId: string }[]).map((r) => r.warehouseId))).toEqual(
      new Set([w.whA, w.whB]),
    );
  });
});
