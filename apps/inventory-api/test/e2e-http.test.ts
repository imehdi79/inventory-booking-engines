import { randomUUID } from 'node:crypto';
import { hashPassword } from '@repo/tenancy';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { roleAssignments, users } from '../src/db/schema.js';
import { createApp, type TestApp } from './helpers/app.js';
import { createTestDb, type TestDb } from './helpers/db.js';
import { createWorld, type World } from './helpers/world.js';

describe('HTTP end to end', () => {
  let db: TestDb;
  let w: World;
  let api: TestApp;
  beforeAll(async () => {
    db = await createTestDb();
    w = await createWorld(db);
    api = await createApp(db);
    const userId = randomUUID();
    await db.ownerDb.insert(users).values({
      id: userId,
      orgId: w.orgId,
      email: 'wanda@test.example',
      name: 'Wanda Warehouse',
      passwordHash: await hashPassword('correct-horse-battery'),
    });
    await db.ownerDb.insert(roleAssignments).values({
      orgId: w.orgId,
      userId,
      role: 'clerk',
      scopeType: 'warehouse',
      scopeId: w.whA,
    });
  });
  afterAll(async () => {
    await api.close();
    await db.close();
  });

  it('logs in, returns /me and rejects bad credentials with problem+json', async () => {
    const ok = await api
      .http()
      .post('/auth/login')
      .send({ email: 'wanda@test.example', password: 'correct-horse-battery' });
    expect(ok.status).toBe(200);
    const token = (ok.body as { token: string }).token;
    const me = await api.http().get('/me').set('Authorization', `Bearer ${token}`);
    expect(me.body).toMatchObject({ email: 'wanda@test.example', orgId: w.orgId });
    expect((me.body as { permissions: string[] }).permissions).toContain('stock.receive');

    const bad = await api
      .http()
      .post('/auth/login')
      .send({ email: 'wanda@test.example', password: 'nope' });
    expect(bad.status).toBe(401);
    expect(bad.headers['content-type']).toContain('application/problem+json');
    expect(bad.body).toMatchObject({ status: 401 });
  });

  it('answers 401 UNAUTHENTICATED without a token', async () => {
    const res = await api.http().get('/items');
    expect(res.status).toBe(401);
    expect(String((res.body as { type: string }).type)).toContain('#unauthenticated');
  });

  it('answers 403 FORBIDDEN when the role lacks the permission', async () => {
    const token = await api.token(randomUUID(), w.orgId, [{ role: 'sales', scope: null }]);
    const res = await api.http().get('/valuation').set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(403);
    expect(res.body).toMatchObject({ status: 403, instance: '/valuation' });
  });

  it('answers 403 FIELD_NOT_WRITABLE when a clerk sends unitCostMinor', async () => {
    const token = await api.token(randomUUID(), w.orgId, [
      { role: 'clerk', scope: { type: 'warehouse', id: w.whA } },
    ]);
    const res = await api
      .http()
      .post('/receipts')
      .set('Authorization', `Bearer ${token}`)
      .set('Idempotency-Key', randomUUID())
      .send({ itemId: w.plain, warehouseId: w.whA, qty: 1, unitCostMinor: 100 });
    expect(res.status).toBe(403);
    expect(res.body).toMatchObject({
      status: 403,
      errors: [expect.objectContaining({ path: 'unitCostMinor' })],
    });
  });

  it('answers 400 VALIDATION_FAILED with field errors', async () => {
    const token = await api.token(randomUUID(), w.orgId, [{ role: 'admin', scope: null }]);
    const res = await api
      .http()
      .post('/receipts')
      .set('Authorization', `Bearer ${token}`)
      .set('Idempotency-Key', randomUUID())
      .send({ itemId: w.plain, warehouseId: w.whA, qty: 0 });
    expect(res.status).toBe(400);
    expect((res.body as { errors: { path: string }[] }).errors.map((e) => e.path)).toContain('qty');
  });
});
