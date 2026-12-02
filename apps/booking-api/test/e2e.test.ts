import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { addDays, bookingEndpoints, localDate } from '@repo/contracts';
import { buildOpenApiDocument, mountDocs } from '@repo/server-kit';
import { sql } from 'drizzle-orm';
import supertest from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { sign } from '../src/channel/signature.js';
import type { BookingConfig } from '../src/config.js';
import { seedDatabase } from '../src/seed/seed.js';
import { PROPERTY, USER } from '../src/seed/ids.js';
import { createTestDb, type TestDb } from './support/db.js';
import { Harness } from './support/world.js';

const SECRET = 'a-test-webhook-secret';

describe('HTTP e2e: auth, permissions, idempotency, problem+json, mock channel', () => {
  let db: TestDb;
  let app: INestApplication;
  let h: Harness;
  let api: ReturnType<typeof supertest>;
  const tokens: Record<string, string> = {};

  const login = async (id: string): Promise<string> => {
    const res = await api.post('/auth/demo-login').send({ userId: id }).expect(200);
    return (res.body as { token: string }).token;
  };
  const auth = (who: string) => ({ Authorization: `Bearer ${tokens[who]}` });
  const key = () => `k-${randomUUID()}`;

  beforeAll(async () => {
    process.env.DEMO_MODE = 'true';
    db = await createTestDb();
    await seedDatabase({ ownerUrl: db.ownerUrl, rwUrl: db.rwUrl });
    h = new Harness(db);
    const cfg = {
      NODE_ENV: 'test',
      PORT: 0,
      DATABASE_URL: db.rwUrl,
      DATABASE_URL_JOBS: db.jobsUrl,
      JWT_SECRET: 'x'.repeat(40),
      JWT_ISSUER: 'booking-api',
      DEMO_MODE: true,
      CORS_ORIGINS: [],
      LOG_LEVEL: 'silent',
      HOLD_TTL_SECONDS: 600,
      SWEEPER_INTERVAL_MS: 30000,
      ALLOTMENT_RELEASE_INTERVAL_MS: 60000,
      OUTBOX_RELAY_INTERVAL_MS: 2000,
      OUTBOX_BATCH_SIZE: 20,
      OUTBOX_MAX_ATTEMPTS: 8,
      CHANNEL_WEBHOOK_URL: 'http://localhost:1/none',
      CHANNEL_WEBHOOK_SECRET: SECRET,
      MOCK_CHANNEL_FAILURE_RATE: 0.2,
      PAYMENT_TIMEOUT_MS: 3000,
      JOBS_ENABLED: false,
    } satisfies BookingConfig;
    let call = 0;
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule.register(cfg, { random: () => (call++ % 2 === 0 ? 0 : 0.99) })], // fail, pass, fail, ...
    }).compile();
    app = moduleRef.createNestApplication({ rawBody: true });
    mountDocs(
      app,
      buildOpenApiDocument(bookingEndpoints, { title: 'Booking Engine API', version: '1.0.0' }),
    );
    await app.init();
    api = supertest(app.getHttpServer() as Parameters<typeof supertest>[0]);
    for (const [name, id] of Object.entries(USER)) tokens[name] = await login(id);
  });
  afterAll(async () => {
    await app.close();
    await h.close();
    await db.drop();
  });

  it('401 problem+json without a token; /health is public; /docs serves OpenAPI', async () => {
    const res = await api.get('/availability').expect(401);
    expect(res.headers['content-type']).toMatch(/application\/problem\+json/);
    expect(res.body).toMatchObject({
      code: 'UNAUTHENTICATED',
      status: 401,
      instance: '/availability',
    });
    await api.get('/health').expect(200);
    await api.get('/ready').expect(200);
    const doc = await api.get('/docs/openapi.json').expect(200);
    expect((doc.body as { paths: object }).paths).toHaveProperty(['/bookings/{id}/confirm']);
  });

  it('403 FORBIDDEN when the role lacks the permission', async () => {
    const res = await api
      .post('/ari/updates')
      .set(auth('alex'))
      .set('Idempotency-Key', key())
      .send({
        propertyId: PROPERTY.quay,
        roomTypeId: randomUUID(),
        from: '2030-01-01',
        to: '2030-01-02',
        set: { stopSell: true },
      })
      .expect(403);
    expect(res.body).toMatchObject({ code: 'FORBIDDEN' });
    await api.post('/demo/race').set(auth('alex')).send({ attempts: 1, rooms: 1 }).expect(200); // everyone has demo.race
  });

  it('400 on a missing Idempotency-Key and on an unknown payment token', async () => {
    const res = await api.post('/bookings').set(auth('alex')).send({}).expect(400);
    expect(res.body).toMatchObject({ code: 'IDEMPOTENCY_KEY_REQUIRED' });
    const bad = await api
      .post(`/bookings/${randomUUID()}/confirm`)
      .set(auth('alex'))
      .set('Idempotency-Key', key())
      .send({ paymentToken: 'tok_nope' })
      .expect(400);
    expect(bad.body).toMatchObject({ code: 'VALIDATION_FAILED' });
  });

  describe('hold, replay, tok_timeout retry, field visibility', () => {
    let bookingId = '';
    const holdBody = (() => {
      const today = localDate('Europe/Lisbon', new Date());
      return {
        propertyId: PROPERTY.quay,
        roomTypeId: '' as string,
        ratePlanId: '' as string,
        checkIn: addDays(today, 40),
        checkOut: addDays(today, 42),
        rooms: 1,
        guestName: 'E2E Guest',
      };
    })();

    it('hold is replayed for the same key and body; a different body is 422', async () => {
      const detail = await api.get(`/properties/${PROPERTY.quay}`).set(auth('alex')).expect(200);
      const d = detail.body as {
        roomTypes: { id: string; code: string }[];
        ratePlans: { id: string; code: string }[];
      };
      holdBody.roomTypeId = d.roomTypes.find((r) => r.code === 'STD')?.id ?? '';
      holdBody.ratePlanId = d.ratePlans.find((r) => r.code === 'BAR')?.id ?? '';
      const k = key();
      const first = await api
        .post('/bookings')
        .set(auth('alex'))
        .set('Idempotency-Key', k)
        .send(holdBody)
        .expect(201);
      const replay = await api
        .post('/bookings')
        .set(auth('alex'))
        .set('Idempotency-Key', k)
        .send(holdBody)
        .expect(201);
      expect(replay.headers['idempotent-replayed']).toBe('true');
      expect(replay.body).toEqual(first.body);
      bookingId = (first.body as { id: string }).id;
      const reuse = await api
        .post('/bookings')
        .set(auth('alex'))
        .set('Idempotency-Key', k)
        .send({ ...holdBody, rooms: 2 })
        .expect(422);
      expect(reuse.body).toMatchObject({ code: 'IDEMPOTENCY_KEY_REUSED' });
      const rows = await h.ownerDb.execute<{ n: number }>(
        sql`SELECT count(*)::int AS n FROM bookings WHERE guest_name = 'E2E Guest'`,
      );
      expect(rows.rows[0]?.n).toBe(1);
      // agent view: sell only
      const b = first.body as Record<string, unknown>;
      expect(b).toHaveProperty('sellTotal');
      for (const k2 of ['netTotal', 'priceTotal', 'marginTotal']) expect(b).not.toHaveProperty(k2);
    });

    it('confirm with tok_timeout: 504, then the retry with the same key confirms; one charge', async () => {
      const k = key();
      const body = { paymentToken: 'tok_timeout' };
      const first = await api
        .post(`/bookings/${bookingId}/confirm`)
        .set(auth('alex'))
        .set('Idempotency-Key', k)
        .send(body)
        .expect(504);
      expect(first.body).toMatchObject({ code: 'PAYMENT_TIMEOUT' });
      const retry = await api
        .post(`/bookings/${bookingId}/confirm`)
        .set(auth('alex'))
        .set('Idempotency-Key', k)
        .send(body)
        .expect(200);
      expect(retry.body).toMatchObject({ status: 'confirmed' });
      expect(await h.payments.chargeCount(bookingId)).toBe(1);
      const again = await api
        .post(`/bookings/${bookingId}/confirm`)
        .set(auth('alex'))
        .set('Idempotency-Key', k)
        .send(body)
        .expect(200);
      expect(again.headers['idempotent-replayed']).toBe('true');
      expect(await h.payments.chargeCount(bookingId)).toBe(1);
    });

    it('the same booking shows each role its own fields (hotel: net only, desk: no money, manager: all)', async () => {
      const get = async (who: string) =>
        (await api.get(`/bookings/${bookingId}`).set(auth(who)).expect(200)).body as {
          booking: Record<string, unknown>;
          nights: Record<string, unknown>[];
        };
      const hana = await get('hana');
      expect(hana.booking).toHaveProperty('netTotal');
      for (const k of ['sellTotal', 'marginTotal', 'penaltySell'])
        expect(hana.booking).not.toHaveProperty(k);
      const fiona = await get('fiona');
      for (const k of ['priceTotal', 'netTotal', 'sellTotal', 'marginTotal'])
        expect(fiona.booking).not.toHaveProperty(k);
      const maya = await get('maya');
      for (const k of ['netTotal', 'sellTotal', 'marginTotal'])
        expect(maya.booking).toHaveProperty(k);
      await api.get(`/bookings/${bookingId}`).set(auth('theo')).expect(404); // another agency
      await api.get(`/bookings/${bookingId}`).set(auth('olga')).expect(404); // another hotel group
    });

    it('cancel: agents cannot, the manager can and gets the penalty preview', async () => {
      await api
        .post(`/bookings/${bookingId}/cancel`)
        .set(auth('alex'))
        .set('Idempotency-Key', key())
        .send({})
        .expect(403);
      const quote = await api
        .get(`/bookings/${bookingId}/cancellation-quote`)
        .set(auth('maya'))
        .expect(200);
      expect(quote.body).toMatchObject({ free: true });
      const res = await api
        .post(`/bookings/${bookingId}/cancel`)
        .set(auth('maya'))
        .set('Idempotency-Key', key())
        .send({})
        .expect(200);
      expect(res.body).toMatchObject({ status: 'cancelled' });
      const events = await api.get(`/bookings/${bookingId}`).set(auth('hana')).expect(200);
      expect((events.body as { events: unknown[] }).events).toHaveLength(3);
    });
  });

  describe('mock channel', () => {
    const envelope = () => ({
      id: randomUUID(),
      type: 'booking.expired',
      occurredAt: new Date().toISOString(),
      orgId: randomUUID(),
      aggregateType: 'booking',
      aggregateId: randomUUID(),
      payload: { bookingId: randomUUID(), ref: 'BK-TEST' },
    });
    const post = (body: object, signature?: string) => {
      const raw = JSON.stringify(body);
      return api
        .post('/mock-channel/inbox')
        .set('content-type', 'application/json')
        .set('X-Signature', signature ?? sign(raw, SECRET))
        .send(raw);
    };

    it('rejects a bad signature; simulated failure (503) then success; duplicates are deduped', async () => {
      const e = envelope();
      await post(e, 'sha256=00').expect(401);
      await post(e).expect(503); // random() = 0 < failure rate
      const ok = await post(e).expect(200);
      expect(ok.body).toEqual({ received: true, duplicate: false });
      await post(e).expect(503);
      const dup = await post(e).expect(200);
      expect(dup.body).toEqual({ received: true, duplicate: true });
      const n = await h.ownerDb.execute<{ n: number }>(
        sql`SELECT count(*)::int AS n FROM channel_inbox WHERE event_id = ${e.id}::uuid`,
      );
      expect(n.rows[0]?.n).toBe(1);
    });

    it('only hotel roles read the delivery log', async () => {
      await api.get('/channel/events').set(auth('rafael')).expect(200);
      await api.get('/channel/events').set(auth('maya')).expect(403);
    });
  });
});
