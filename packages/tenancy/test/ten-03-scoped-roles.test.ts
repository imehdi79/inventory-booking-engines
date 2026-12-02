import request from 'supertest';
import type { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { can } from '../src/index.js';
import { PERMISSIONS, createTestApp, login, seedUsers, WH_1, WH_2 } from './app.js';
import { startDb, type TestDb } from './support.js';

describe('TEN-03 pure can()', () => {
  const clerk = [{ role: 'clerk', scope: { type: 'warehouse', id: WH_1 } }];
  it('a scoped grant works only inside its scope', () => {
    expect(can(clerk, PERMISSIONS, 'gadget.create', { type: 'warehouse', id: WH_1 })).toBe(true);
    expect(can(clerk, PERMISSIONS, 'gadget.create', { type: 'warehouse', id: WH_2 })).toBe(false);
    expect(can(clerk, PERMISSIONS, 'gadget.create', { type: 'property', id: WH_1 })).toBe(false);
  });
});

describe('TEN-03 guard over HTTP', () => {
  let db: TestDb;
  let app: INestApplication;
  let clerk: string;
  let admin: string;
  const key = () => `key-${Math.random().toString(36).slice(2)}-${Date.now()}`;
  const post = (token: string, body: object, path = '/gadgets') =>
    request(app.getHttpServer())
      .post(path)
      .set('Authorization', `Bearer ${token}`)
      .set('Idempotency-Key', key())
      .send(body);

  beforeAll(async () => {
    db = await startDb();
    await seedUsers(db);
    app = await createTestApp(db);
    clerk = await login(app, request, 'clerk@acme.test');
    admin = await login(app, request, 'admin@acme.test');
  });
  afterAll(async () => {
    await app.close();
    await db.stop();
  });

  it('clerk may create in their warehouse', async () => {
    const res = await post(clerk, { name: 'ok', warehouseId: WH_1 });
    expect(res.status).toBe(201);
  });
  it('clerk gets 403 FORBIDDEN problem+json in another warehouse', async () => {
    const res = await post(clerk, { name: 'no', warehouseId: WH_2 });
    expect(res.status).toBe(403);
    expect(res.headers['content-type']).toMatch(/application\/problem\+json/);
    expect(res.body).toMatchObject({ code: 'FORBIDDEN', status: 403, instance: '/gadgets' });
  });
  it('clerk with no scope id in the body is denied (fail closed), admin passes to validation', async () => {
    expect((await post(clerk, { name: 'x' })).status).toBe(403);
    expect((await post(admin, { name: 'x' })).status).toBe(400);
  });
  it('admin (unscoped) may create anywhere', async () => {
    expect((await post(admin, { name: 'adm', warehouseId: WH_2 })).status).toBe(201);
  });
  it('resolver scope source works', async () => {
    expect((await post(clerk, {}, `/gadgets/by-resolver/${WH_1}`)).status).toBe(200);
    expect((await post(clerk, {}, `/gadgets/by-resolver/${WH_2}`)).status).toBe(403);
    expect((await post(admin, {}, `/gadgets/by-resolver/${WH_2}`)).status).toBe(200);
  });
  it('no token / bad token is 401 UNAUTHENTICATED', async () => {
    const none = await request(app.getHttpServer()).get('/gadgets');
    expect(none.status).toBe(401);
    expect(none.body.code).toBe('UNAUTHENTICATED');
    const bad = await request(app.getHttpServer())
      .get('/gadgets')
      .set('Authorization', 'Bearer x.y.z');
    expect(bad.status).toBe(401);
  });
});
