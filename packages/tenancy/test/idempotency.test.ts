import request from 'supertest';
import type { INestApplication } from '@nestjs/common';
import { requestHash } from '@repo/server-kit';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestApp, hooks, login, seedUsers, USER_CLERK, WH_1 } from './app.js';
import { startDb, type TestDb, WH_2 } from './support.js';

describe('idempotency (CONTRACT 3.4)', () => {
  let db: TestDb;
  let app: INestApplication;
  let clerk: string;
  let admin: string;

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

  const send = (token: string, key: string | undefined, body: object) => {
    const r = request(app.getHttpServer()).post('/gadgets').set('Authorization', `Bearer ${token}`);
    return (key ? r.set('Idempotency-Key', key) : r).send(body);
  };
  const gadgets = async (name: string) =>
    Number(
      (await db.owner.query('SELECT count(*) n FROM gadgets WHERE name=$1', [name])).rows[0].n,
    );
  const keyRow = async (key: string) =>
    (await db.owner.query('SELECT * FROM idempotency_keys WHERE key=$1', [key])).rows[0];

  it('requires a valid Idempotency-Key', async () => {
    const res = await send(clerk, undefined, { name: 'nokey', warehouseId: WH_1 });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('IDEMPOTENCY_KEY_REQUIRED');
    expect((await send(clerk, 'short', { name: 'nokey', warehouseId: WH_1 })).status).toBe(400);
  });

  it('replays the stored status and body, executing once', async () => {
    const before = hooks.executions;
    const first = await send(clerk, 'replay-key-0001', { name: 'replay', warehouseId: WH_1 });
    const second = await send(clerk, 'replay-key-0001', { warehouseId: WH_1, name: 'replay' });
    expect(first.status).toBe(201);
    expect(second.status).toBe(201);
    expect(second.body).toEqual(first.body);
    expect(Object.keys(second.body as object)).toEqual(['id', 'name']); // the stored body is the serialized one
    expect(second.headers['idempotent-replayed']).toBe('true');
    expect(first.headers['idempotent-replayed']).toBeUndefined();
    expect(hooks.executions - before).toBe(1);
    expect(await gadgets('replay')).toBe(1);
    expect((await keyRow('replay-key-0001')).status).toBe('completed');
  });

  it('a different body or a different user is 422 IDEMPOTENCY_KEY_REUSED', async () => {
    await send(clerk, 'reuse-key-00001', { name: 'r1', warehouseId: WH_1 });
    const other = await send(clerk, 'reuse-key-00001', { name: 'r2', warehouseId: WH_1 });
    expect(other.status).toBe(422);
    expect(other.body.code).toBe('IDEMPOTENCY_KEY_REUSED');
    const asAdmin = await send(admin, 'reuse-key-00001', { name: 'r1', warehouseId: WH_1 });
    expect(asAdmin.status).toBe(422);
  });

  it('a duplicate while the first is running is 409 REQUEST_IN_PROGRESS', async () => {
    hooks.arm();
    const body = { name: 'slow', warehouseId: WH_1, mode: 'hold' };
    const first = send(clerk, 'inprog-key-0001', body).then((r) => r);
    await hooks.entered;
    const dup = await send(clerk, 'inprog-key-0001', body);
    expect(dup.status).toBe(409);
    expect(dup.body.code).toBe('REQUEST_IN_PROGRESS');
    hooks.release();
    expect((await first).status).toBe(201);
    expect(await gadgets('slow')).toBe(1);
  });

  it('stores a 4xx problem (business tx rolled back) and replays it', async () => {
    const before = hooks.executions;
    const body = { name: 'fail409', warehouseId: WH_1, mode: 'fail409' };
    const first = await send(clerk, 'fail4xx-key-001', body);
    const second = await send(clerk, 'fail4xx-key-001', body);
    expect(first.status).toBe(409);
    expect(second.status).toBe(409);
    expect(second.headers['content-type']).toMatch(/problem\+json/);
    expect(second.body).toEqual(first.body);
    expect(second.headers['idempotent-replayed']).toBe('true');
    expect(hooks.executions - before).toBe(1);
    expect(await gadgets('fail409')).toBe(0);
  });

  it('does not store a 5xx: the key is freed, nothing leaks, a retry re-executes', async () => {
    const before = hooks.executions;
    const body = { name: 'boom', warehouseId: WH_1, mode: 'boom' };
    const first = await send(clerk, 'boom-key-000001', body);
    expect(first.status).toBe(500);
    expect(first.body).toMatchObject({ code: 'INTERNAL', status: 500 });
    expect(JSON.stringify(first.body)).not.toMatch(/kaboom|stack/);
    expect(await keyRow('boom-key-000001')).toBeUndefined();
    expect((await send(clerk, 'boom-key-000001', body)).status).toBe(500);
    expect(hooks.executions - before).toBe(2);
    expect(await gadgets('boom')).toBe(0);
  });

  it('hashes the concrete path: one key on two resource ids is 422, never a replay', async () => {
    const post = (wh: string) =>
      request(app.getHttpServer())
        .post(`/gadgets/by-resolver/${wh}`)
        .set('Authorization', `Bearer ${admin}`)
        .set('Idempotency-Key', 'path-key-000001')
        .send({});
    const first = await post(WH_1);
    expect(first.status).toBe(200);
    expect(first.body).toEqual({ ok: true, wh: WH_1 });
    const second = await post(WH_2);
    expect(second.status).toBe(422);
    expect(second.body.code).toBe('IDEMPOTENCY_KEY_REUSED');
  });

  it('does not store VALIDATION_FAILED: the client can fix the body and reuse the key', async () => {
    const bad = await send(clerk, 'invalid-key-0001', { name: '', warehouseId: WH_1 });
    expect(bad.status).toBe(400);
    expect(bad.body.code).toBe('VALIDATION_FAILED');
    expect(await keyRow('invalid-key-0001')).toBeUndefined();
    const fixed = await send(clerk, 'invalid-key-0001', { name: 'fixed', warehouseId: WH_1 });
    expect(fixed.status).toBe(201);
    expect(await gadgets('fixed')).toBe(1);
  });

  it('completes the key in the business tx: a lost lock rolls the effect back (409)', async () => {
    hooks.arm();
    const body = { name: 'lostlock', warehouseId: WH_1, mode: 'hold' };
    const first = send(clerk, 'lost-key-000001', body).then((r) => r);
    await hooks.entered;
    await db.owner.query(
      `UPDATE idempotency_keys SET lock_token = gen_random_uuid() WHERE key=$1`,
      ['lost-key-000001'],
    );
    hooks.release();
    const res = await first;
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('REQUEST_IN_PROGRESS');
    expect(await gadgets('lostlock')).toBe(0);
  });

  it('takes over a stale in_progress key', async () => {
    const body = { name: 'stale', warehouseId: WH_1 };
    const hash = requestHash({ method: 'POST', path: '/gadgets', userId: USER_CLERK, body });
    await db.owner.query(
      `INSERT INTO idempotency_keys (org_id, key, user_id, request_hash, status, lock_token, locked_until, expires_at)
       SELECT org_id, 'stale-key-00001', id, $2, 'in_progress', gen_random_uuid(), now() - interval '1 minute', now() + interval '1 day'
       FROM users WHERE id = $1`,
      [USER_CLERK, hash],
    );
    const res = await send(clerk, 'stale-key-00001', body);
    expect(res.status).toBe(201);
    expect((await keyRow('stale-key-00001')).status).toBe('completed');
    expect(await gadgets('stale')).toBe(1);
  });
});
