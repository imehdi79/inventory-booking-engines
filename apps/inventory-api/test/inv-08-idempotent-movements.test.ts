import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp, type TestApp } from './helpers/app.js';
import { createTestDb, type TestDb } from './helpers/db.js';
import { createWorld, integrityMismatches, services, type World } from './helpers/world.js';

describe('INV-08 idempotent movements', () => {
  let db: TestDb;
  let w: World;
  let api: TestApp;
  let token: string;
  let userId: string;
  beforeAll(async () => {
    db = await createTestDb();
    w = await createWorld(db);
    api = await createApp(db);
    userId = randomUUID();
    token = await api.token(userId, w.orgId, [{ role: 'admin', scope: null }]);
    const a = w.actor();
    await w.tx(a, (tx) =>
      services.stock.receive(tx, a, {
        itemId: w.plain,
        warehouseId: w.whA,
        qty: 100,
        unitCostMinor: 5,
      }),
    );
  });
  afterAll(async () => {
    await api.close();
    await db.close();
  });

  const movements = async () =>
    Number(
      (
        await db.owner.query<{ n: string }>(
          "select count(*) as n from stock_movements where type = 'issue'",
        )
      ).rows[0]?.n,
    );
  const issue = (key: string, qty = 1) =>
    api
      .http()
      .post('/issues')
      .set('Authorization', `Bearer ${token}`)
      .set('Idempotency-Key', key)
      .send({ itemId: w.plain, warehouseId: w.whA, qty });

  it('INV-08 the same key replays the stored response and writes one movement', async () => {
    const key = `key-${randomUUID()}`;
    const first = await issue(key);
    const second = await issue(key);
    expect(first.status).toBe(201);
    expect(second.status).toBe(201);
    expect(second.headers['idempotent-replayed']).toBe('true');
    expect(second.body).toEqual(first.body);
    expect(await movements()).toBe(1);
  });

  it('INV-08 the same key with another body is refused', async () => {
    const key = `key-${randomUUID()}`;
    expect((await issue(key, 1)).status).toBe(201);
    const res = await issue(key, 2);
    expect(res.status).toBe(422);
    expect(res.body).toMatchObject({ status: 422 });
    expect(res.headers['content-type']).toContain('application/problem+json');
  });

  it('INV-08 a missing key is 400', async () => {
    const res = await api
      .http()
      .post('/issues')
      .set('Authorization', `Bearer ${token}`)
      .send({ itemId: w.plain, warehouseId: w.whA, qty: 1 });
    expect(res.status).toBe(400);
  });

  it('INV-08 ten parallel requests with one key: one movement, never two', async () => {
    const before = await movements();
    const key = `key-${randomUUID()}`;
    const results = await Promise.all(Array.from({ length: 10 }, () => issue(key, 2)));
    const ok = results.filter((r) => r.status === 201);
    expect(ok.length).toBeGreaterThanOrEqual(1);
    for (const r of results) expect([201, 409]).toContain(r.status);
    expect(await movements()).toBe(before + 1);
    expect(await integrityMismatches(w, w.actor())).toEqual([]);
  });
});
