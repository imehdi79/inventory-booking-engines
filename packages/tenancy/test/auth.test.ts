import request from 'supertest';
import { Controller, Get, type INestApplication } from '@nestjs/common';
import { SignJWT } from 'jose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  PgUserDirectory,
  hashPassword,
  signToken,
  verifyPassword,
  verifyToken,
} from '../src/index.js';
import { ISSUER, PASSWORD, SECRET, USER_ADMIN, WH_1, createTestApp, seedUsers } from './app.js';
import { startDb, type TestDb } from './support.js';

describe('auth, /me, demo routes, startup check', () => {
  let db: TestDb;
  beforeAll(async () => {
    db = await startDb();
    await seedUsers(db);
  });
  afterAll(async () => {
    await db.stop();
  });

  it('argon2id hashes verify, wrong password and garbage hash do not', async () => {
    const h = await hashPassword('pw');
    expect(h).toMatch(/^\$argon2id\$/);
    expect(await verifyPassword(h, 'pw')).toBe(true);
    expect(await verifyPassword(h, 'nope')).toBe(false);
    expect(await verifyPassword('garbage', 'pw')).toBe(false);
  });

  it('tokens round-trip, and wrong secret, issuer, expiry or alg are rejected', async () => {
    const user = {
      id: USER_ADMIN,
      orgId: WH_1,
      orgKind: 'company' as const,
      orgName: 'O',
      email: 'e@x.test',
      name: 'N',
      passwordHash: '',
    };
    const roles = [{ role: 'clerk', scope: { type: 'warehouse', id: WH_1 } }];
    const cfg = { secret: SECRET, issuer: ISSUER };
    const { token, expiresAt } = await signToken(user, roles, cfg);
    expect(await verifyToken(token, cfg)).toMatchObject({
      userId: USER_ADMIN,
      orgId: WH_1,
      orgKind: 'company',
      name: 'N',
      roles,
    });
    expect(new Date(expiresAt).getTime()).toBeGreaterThan(Date.now() + 3_500_000);
    await expect(verifyToken(token, { secret: 'x'.repeat(40), issuer: ISSUER })).rejects.toThrow();
    await expect(verifyToken(token, { secret: SECRET, issuer: 'other' })).rejects.toThrow();
    const expired = await signToken(user, roles, { ...cfg, ttlSeconds: -10 });
    await expect(verifyToken(expired.token, cfg)).rejects.toThrow();
    const hs512 = await new SignJWT({})
      .setProtectedHeader({ alg: 'HS512' })
      .setSubject('x')
      .setIssuer(ISSUER)
      .sign(new TextEncoder().encode(SECRET));
    await expect(verifyToken(hs512, cfg)).rejects.toThrow();
  });

  it('PgUserDirectory reads through the SECURITY DEFINER functions', async () => {
    const dir = new PgUserDirectory(db.rwDb);
    expect((await dir.findByEmail('CLERK@acme.test'))?.name).toBe('Carl Clerk');
    expect((await dir.findById(USER_ADMIN))?.orgName).toBe('Acme');
    expect(await dir.findByEmail('ghost@x.test')).toBeNull();
    const demo = await dir.listDemoUsers();
    expect(demo.map((d) => d.email.toLowerCase()).sort()).toEqual([
      'admin@acme.test',
      'clerk@acme.test',
    ]);
    expect(demo.find((d) => d.roles[0] === 'clerk')).toMatchObject({
      roles: ['clerk'],
      can: 'receive',
      cannot: 'costs',
    });
    const p = await db.owner.query(
      `SELECT proconfig FROM pg_proc WHERE proname='auth_find_user_by_email'`,
    );
    expect(p.rows[0].proconfig).toContain('search_path=public, pg_temp');
    await expect(
      db.owner.query(`SET ROLE app_jobs; SELECT * FROM auth_find_user_by_email('a')`),
    ).rejects.toThrow(/permission denied/);
  });

  describe('with DEMO_MODE=false', () => {
    let app: INestApplication;
    beforeAll(async () => {
      app = await createTestApp(db);
    });
    afterAll(async () => {
      await app.close();
    });
    const srv = () => request(app.getHttpServer());

    it('logs in, returns Me with permissions, and /me works with the token', async () => {
      const res = await srv()
        .post('/auth/login')
        .send({ email: 'clerk@acme.test', password: PASSWORD });
      expect(res.status).toBe(200);
      expect(res.body.user).toMatchObject({
        email: 'Clerk@acme.test',
        orgName: 'Acme',
        orgKind: 'company',
        roles: [{ role: 'clerk', scope: { type: 'warehouse', id: WH_1 } }],
        permissions: ['gadget.create', 'gadget.read'],
      });
      const me = await srv().get('/me').set('Authorization', `Bearer ${res.body.token}`);
      expect(me.status).toBe(200);
      expect(me.body.userId).toBeTruthy();
      expect(me.headers['x-request-id']).toMatch(/^[0-9a-f-]{36}$/);
    });
    it('rejects bad credentials and bad bodies', async () => {
      const bad = await srv()
        .post('/auth/login')
        .send({ email: 'clerk@acme.test', password: 'nope' });
      expect(bad.status).toBe(401);
      expect(bad.body.code).toBe('INVALID_CREDENTIALS');
      const ghost = await srv().post('/auth/login').send({ email: 'ghost@x.test', password: 'x' });
      expect(ghost.status).toBe(401);
      const invalid = await srv().post('/auth/login').send({ email: 'nope' });
      expect(invalid.status).toBe(400);
      expect(invalid.body.code).toBe('VALIDATION_FAILED');
      expect(invalid.body.errors.map((e: { path: string }) => e.path).sort()).toEqual([
        'email',
        'password',
      ]);
    });
    it('demo routes are 404', async () => {
      expect((await srv().get('/auth/demo-users')).status).toBe(404);
      expect((await srv().post('/auth/demo-login').send({ userId: USER_ADMIN })).status).toBe(404);
    });
    it('echoes a valid x-request-id and replaces an invalid one', async () => {
      const id = '123e4567-e89b-42d3-a456-426614174000';
      expect((await srv().get('/me').set('x-request-id', id)).headers['x-request-id']).toBe(id);
      const junk = await srv().get('/me').set('x-request-id', 'junk');
      expect(junk.headers['x-request-id']).not.toBe('junk');
    });
    it('problem+json carries type, title, status, code, instance', async () => {
      const res = await srv().get('/me');
      expect(res.status).toBe(401);
      expect(res.headers['content-type']).toMatch(/^application\/problem\+json/);
      expect(res.body).toEqual({
        type: 'https://github.com/imehdi79/resume_projects/blob/main/docs/errors.md#unauthenticated',
        title: 'Authentication required',
        status: 401,
        code: 'UNAUTHENTICATED',
        instance: '/me',
      });
    });
  });

  describe('with DEMO_MODE=true', () => {
    let app: INestApplication;
    beforeAll(async () => {
      app = await createTestApp(db, { demo: true });
    });
    afterAll(async () => {
      await app.close();
    });
    it('lists demo users and logs in without a password', async () => {
      const users = await request(app.getHttpServer()).get('/auth/demo-users');
      expect(users.status).toBe(200);
      expect(users.body).toHaveLength(2);
      const login = await request(app.getHttpServer())
        .post('/auth/demo-login')
        .send({ userId: USER_ADMIN });
      expect(login.status).toBe(200);
      expect(login.body.token).toBeTruthy();
      const nonDemo = await request(app.getHttpServer())
        .post('/auth/demo-login')
        .send({ userId: '00000000-0000-4000-8000-000000000003' });
      expect(nonDemo.status).toBe(404);
    });
  });

  it('refuses to start when an authenticated route lacks @Can/@Authenticated or @Serialize', async () => {
    @Controller('bad')
    class BadController {
      @Get('a')
      a(): string {
        return 'x';
      }
    }
    await expect(createTestApp(db, { controllers: [BadController] })).rejects.toThrow(
      /BadController\.a[\s\S]*@Can[\s\S]*BadController\.a[\s\S]*@Serialize/,
    );
  });
});
