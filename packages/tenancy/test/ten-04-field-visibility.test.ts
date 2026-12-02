import request from 'supertest';
import type { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestApp, login, seedUsers, WH_1, ORG_A, PASSWORD } from './app.js';
import { hashPassword } from '../src/index.js';
import { startDb, type TestDb } from './support.js';

describe('TEN-04 field visibility and write policy', () => {
  let db: TestDb;
  let app: INestApplication;

  beforeAll(async () => {
    db = await startDb();
    await seedUsers(db);
    await db.owner.query(
      `INSERT INTO users (org_id, email, name, password_hash) VALUES ($1,'aud@acme.test','Aud',$2)`,
      [ORG_A, await hashPassword(PASSWORD)],
    );
    await db.owner.query(
      `INSERT INTO role_assignments (org_id, user_id, role) SELECT $1, id, 'auditor' FROM users WHERE email='aud@acme.test'`,
      [ORG_A],
    );
    await db.owner.query(`INSERT INTO gadgets (org_id, name, cost) VALUES ($1,'g1',5)`, [ORG_A]);
    app = await createTestApp(db);
  });
  afterAll(async () => {
    await app.close();
    await db.stop();
  });

  const expected: Record<string, string[]> = {
    'admin@acme.test': ['id', 'name', 'cost'],
    'aud@acme.test': ['id', 'name', 'cost'],
    'clerk@acme.test': ['id', 'name'],
  };
  for (const [email, keys] of Object.entries(expected)) {
    it(`${email} sees exactly ${keys.join(',')}`, async () => {
      const token = await login(app, request, email);
      const res = await request(app.getHttpServer())
        .get('/gadgets')
        .set('Authorization', `Bearer ${token}`);
      expect(res.status).toBe(200);
      expect(Object.keys((res.body as object[])[0] as object)).toEqual(keys);
    });
  }

  it('the serialized body of a POST also has no restricted key', async () => {
    const token = await login(app, request, 'clerk@acme.test');
    const res = await request(app.getHttpServer())
      .post('/gadgets')
      .set('Authorization', `Bearer ${token}`)
      .set('Idempotency-Key', 'field-vis-0001')
      .send({ name: 'n', warehouseId: WH_1 });
    expect(Object.keys(res.body as object)).toEqual(['id', 'name']);
  });

  it('writing a restricted field is 403 FIELD_NOT_WRITABLE with errors[], and does not claim the key', async () => {
    const token = await login(app, request, 'clerk@acme.test');
    const send = (body: object) =>
      request(app.getHttpServer())
        .post('/gadgets')
        .set('Authorization', `Bearer ${token}`)
        .set('Idempotency-Key', 'field-write-0001')
        .send(body);
    const res = await send({ name: 'n', warehouseId: WH_1, cost: 9 });
    expect(res.status).toBe(403);
    expect(res.body).toMatchObject({ code: 'FIELD_NOT_WRITABLE', errors: [{ path: 'cost' }] });
    // the same key is still free for a corrected body
    expect((await send({ name: 'n2', warehouseId: WH_1 })).status).toBe(201);
  });
});
