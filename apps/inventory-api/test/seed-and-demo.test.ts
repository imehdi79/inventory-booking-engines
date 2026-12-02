import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SEED_IDS, seedDatabase } from '../src/db/seeder.js';
import { APP_TABLES } from '../src/db/schema.js';
import { createApp, type TestApp } from './helpers/app.js';
import { createTestDb, type TestDb } from './helpers/db.js';

/** Seeds a database and walks the "Try this" steps of CONTRACT 10.1 over HTTP. */
describe('seed and demo', () => {
  let db: TestDb;
  let api: TestApp;
  const tokens: Record<string, string> = {};
  const opts = () => ({ ownerUrl: db.url('app_owner'), rwUrl: db.url('app_rw') });

  beforeAll(async () => {
    db = await createTestDb();
    expect(await seedDatabase(opts())).toBe(true);
    api = await createApp(db);
    const grant = (role: string, wh: string | null) => [
      { role, scope: wh ? { type: 'warehouse', id: wh } : null },
    ];
    const k = SEED_IDS.orgKestrel;
    tokens.ava = await api.token(SEED_IDS.user('ava'), k, grant('admin', null));
    tokens.marco = await api.token(
      SEED_IDS.user('marco'),
      k,
      grant('warehouse_manager', SEED_IDS.whAms),
    );
    tokens.carl = await api.token(SEED_IDS.user('carl'), k, grant('clerk', SEED_IDS.whAms));
    tokens.aude = await api.token(SEED_IDS.user('aude'), k, grant('auditor', null));
  });
  afterAll(async () => {
    await api.close();
    await db.close();
  });

  const as = (who: string) => ({ Authorization: `Bearer ${tokens[who]}` });
  const itemId = (sku: string) => SEED_IDS.item(sku);

  it('does not seed twice', async () => {
    expect(await seedDatabase(opts())).toBe(false);
  });

  it('the seeded ledger is genuine: the integrity check is green', async () => {
    const res = await api.http().get('/integrity').set(as('ava'));
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ ok: true, mismatches: [] });
  });

  it('Try this 1: Carl sees no costs, receives in Amsterdam, is refused in Rotterdam', async () => {
    const stock = await api.http().get('/stock').set(as('carl'));
    expect(JSON.stringify(stock.body)).not.toMatch(/avgCost|"value"/);
    const post = (wh: string) =>
      api
        .http()
        .post('/receipts')
        .set(as('carl'))
        .set('Idempotency-Key', randomUUID())
        .send({ itemId: itemId('GLV-NIT-M'), warehouseId: wh, qty: 10 });
    expect((await post(SEED_IDS.whAms)).status).toBe(201);
    expect((await post(SEED_IDS.whRtm)).status).toBe(403);
  });

  it('Try this 2: issuing 30 SAL-500 skips the expired lot and takes L-NEAR', async () => {
    const res = await api
      .http()
      .post('/issues')
      .set(as('carl'))
      .set('Idempotency-Key', randomUUID())
      .send({ itemId: itemId('SAL-500'), warehouseId: SEED_IDS.whAms, qty: 30 });
    expect(res.status).toBe(201);
    expect((res.body as { picks: { lotCode: string; qty: number }[] }).picks).toEqual([
      expect.objectContaining({ lotCode: 'L-NEAR', qty: 30 }),
    ]);
  });

  it('Try this 3: Carl requests -40 COF-1KG, it waits, Marco approves', async () => {
    const detail = await api
      .http()
      .get(`/items/${itemId('COF-1KG')}`)
      .set(as('carl'));
    const lotId = (detail.body as { lots: { lotId: string; warehouseId: string }[] }).lots.find(
      (l) => l.warehouseId === SEED_IDS.whAms,
    )?.lotId;
    const req = await api
      .http()
      .post('/adjustments')
      .set(as('carl'))
      .set('Idempotency-Key', randomUUID())
      .send({
        itemId: itemId('COF-1KG'),
        warehouseId: SEED_IDS.whAms,
        lotId,
        qty: -40,
        reason: 'Spoiled',
      });
    expect(req.status).toBe(201);
    expect(req.body).toMatchObject({ status: 'pending_approval' });
    const id = (req.body as { id: string }).id;
    const own = await api
      .http()
      .post(`/adjustments/${id}/approve`)
      .set(as('carl'))
      .set('Idempotency-Key', randomUUID())
      .send({});
    expect(own.status).toBe(403); // a clerk can't approve at all
    const ok = await api
      .http()
      .post(`/adjustments/${id}/approve`)
      .set(as('marco'))
      .set('Idempotency-Key', randomUUID())
      .send({});
    expect(ok.status).toBe(200);
    expect(ok.body).toMatchObject({ status: 'approved' });
  });

  it('Try this 4: Ava reads valuation, the integrity check stays green', async () => {
    const val = await api.http().get('/valuation').set(as('ava'));
    expect(val.status).toBe(200);
    expect((val.body as { warehouses: unknown[] }).warehouses).toHaveLength(2);
    expect((await api.http().get('/integrity').set(as('ava'))).body).toMatchObject({ ok: true });
    expect((await api.http().get('/valuation').set(as('carl'))).status).toBe(403);
  });

  it('seeded extras: low stock, the SO-1042 reservation, the shipped transfer and the pending adjustment', async () => {
    const low = await api.http().get('/stock?lowOnly=true').set(as('aude'));
    expect((low.body as { sku: string }[]).map((r) => r.sku)).toContain('TAPE-50');
    const reservations = await api.http().get('/reservations?status=active').set(as('aude'));
    expect(reservations.body).toEqual([
      expect.objectContaining({ salesOrderRef: 'SO-1042', qty: 20 }),
    ]);
    const transfers = await api.http().get('/transfers?status=shipped').set(as('aude'));
    expect(transfers.body).toEqual([expect.objectContaining({ qty: 50 })]);
    const adj = await api.http().get('/adjustments?status=pending_approval').set(as('aude'));
    expect(adj.body).toEqual([expect.objectContaining({ qty: -50 })]);
  });

  it('Try this 5: the race demo, 50 attempts for 10 units: exactly 10 succeed', async () => {
    const res = await api
      .http()
      .post('/demo/race')
      .set(as('carl'))
      .send({ attempts: 50, units: 10 });
    expect(res.status).toBe(200);
    const body = res.body as {
      attempts: { ok: boolean; code?: string }[];
      succeeded: number;
      expected: number;
    };
    expect(body.attempts).toHaveLength(50);
    expect(body).toMatchObject({ succeeded: 10, expected: 10 });
    expect(body.attempts.filter((a) => !a.ok).every((a) => a.code === 'INSUFFICIENT_STOCK')).toBe(
      true,
    );
    // The sandbox item is hidden and left at zero, and the books still balance.
    const items = await api.http().get('/items').set(as('carl'));
    expect((items.body as { sku: string }[]).some((i) => i.sku.startsWith('RACE-'))).toBe(false);
    expect((await api.http().get('/integrity').set(as('ava'))).body).toMatchObject({ ok: true });
    const { rows } = await db.owner.query('select qty_on_books from items where sandbox');
    expect(rows[0]).toMatchObject({ qty_on_books: 0 });
  });

  it('demo reset: truncate everything, seed again', async () => {
    await db.owner.query(
      `TRUNCATE ${[...APP_TABLES, 'idempotency_keys', 'outbox_deliveries', 'outbox_events', 'role_assignments', 'users', 'organizations'].join(', ')} RESTART IDENTITY CASCADE`,
    );
    expect(await seedDatabase(opts())).toBe(true);
    expect((await api.http().get('/integrity').set(as('ava'))).body).toMatchObject({ ok: true });
  });
});
