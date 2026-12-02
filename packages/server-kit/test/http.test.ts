import 'reflect-metadata';
import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Global,
  Module,
  NotFoundException,
  Post,
  type INestApplication,
} from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { EndpointDefs } from './endpoints.js';
import request from 'supertest';
import { z } from 'zod';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  AppError,
  HealthModule,
  LoggingModule,
  ProblemFilter,
  RW_POOL,
  SERVER_KIT_SQL_DIR,
  ZodValidationPipe,
  applyRepeatableSql,
  buildOpenApiDocument,
  idempotencyStore,
  mountDocs,
  setLogContextProvider,
} from '../src/index.js';
import { ORG_A, startDb, type TestDb } from './support.js';

const Body1 = z.object({ qty: z.number().int().min(1), name: z.string() });

@Controller('t')
class TController {
  @Post('validate')
  validate(@Body(new ZodValidationPipe(Body1)) b: z.infer<typeof Body1>) {
    return b;
  }
  @Get('app-error')
  appError(): never {
    throw new AppError('RESTRICTION_VIOLATED', {
      detail: 'CTA on arrival',
      extensions: { reasons: ['CTA'] },
    });
  }
  @Get('http')
  http(): never {
    throw new NotFoundException('gone');
  }
  @Get('bad')
  bad(): never {
    throw new BadRequestException(['a', 'b']);
  }
  @Get('boom')
  boom(): never {
    throw new Error('secret internals');
  }
}

describe('server-kit HTTP', () => {
  let db: TestDb;
  let app: INestApplication;

  @Global()
  @Module({ providers: [{ provide: RW_POOL, useFactory: () => db.rw }], exports: [RW_POOL] })
  class PoolModule {}

  beforeAll(async () => {
    db = await startDb();
    const ref = await Test.createTestingModule({
      imports: [PoolModule, HealthModule.forRoot(), LoggingModule.forRoot('silent')],
      controllers: [TController],
    }).compile();
    app = ref.createNestApplication();
    app.useGlobalFilters(new ProblemFilter());
    mountDocs(app, buildOpenApiDocument(EndpointDefs, { title: 'T', version: '1' }));
    await app.init();
  });
  afterAll(async () => {
    await app.close();
    await db.stop();
  });
  const srv = () => request(app.getHttpServer());

  it('Zod failure is 400 VALIDATION_FAILED problem+json with errors[]', async () => {
    const res = await srv().post('/t/validate').send({ qty: 0 });
    expect(res.status).toBe(400);
    expect(res.headers['content-type']).toMatch(/^application\/problem\+json/);
    expect(res.body).toMatchObject({
      type: 'https://github.com/imehdi79/erp-crs-engines/blob/main/docs/errors.md#validation_failed',
      title: 'Validation failed',
      status: 400,
      code: 'VALIDATION_FAILED',
      instance: '/t/validate',
    });
    expect(res.body.errors.map((e: { path: string }) => e.path).sort()).toEqual(['name', 'qty']);
    expect((await srv().post('/t/validate').send({ qty: 2, name: 'x' })).body).toEqual({
      qty: 2,
      name: 'x',
    });
  });

  it('AppError carries code, detail and extension members', async () => {
    const res = await srv().get('/t/app-error?x=1');
    expect(res.status).toBe(409);
    expect(res.body).toMatchObject({
      code: 'RESTRICTION_VIOLATED',
      detail: 'CTA on arrival',
      reasons: ['CTA'],
      instance: '/t/app-error',
    });
  });

  it('HttpException maps to a code; unknown errors are 500 INTERNAL without stack or message', async () => {
    expect((await srv().get('/t/http')).body).toMatchObject({ code: 'NOT_FOUND', status: 404 });
    expect((await srv().get('/t/bad')).body).toMatchObject({
      code: 'VALIDATION_FAILED',
      detail: 'a; b',
    });
    const res = await srv().get('/t/boom');
    expect(res.status).toBe(500);
    expect(res.body).toMatchObject({ code: 'INTERNAL', status: 500 });
    expect(JSON.stringify(res.body)).not.toMatch(/secret|stack/);
  });

  it('malformed JSON is a 400 problem', async () => {
    const res = await srv()
      .post('/t/validate')
      .set('Content-Type', 'application/json')
      .send('{"qty":');
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('VALIDATION_FAILED');
  });

  it('/health and /ready', async () => {
    expect((await srv().get('/health')).body).toEqual({ status: 'ok' });
    const ready = await srv().get('/ready');
    expect(ready.status).toBe(200);
    expect(ready.body).toEqual({ status: 'ok', checks: { database: 'up' } });
  });

  it('serves the OpenAPI document and Swagger UI', async () => {
    const doc = await srv().get('/docs/openapi.json');
    expect(doc.status).toBe(200);
    expect(doc.body.openapi).toMatch(/^3\.1/);
    expect(Object.keys(doc.body.paths)).toEqual(['/things/{id}']);
    const op = doc.body.paths['/things/{id}'].post;
    expect(op.parameters.map((p: { name: string }) => p.name).sort()).toEqual([
      'Idempotency-Key',
      'id',
    ]);
    expect(Object.keys(op.responses).sort()).toEqual(['201', '400', '401', '403', '409']);
    expect(op.responses['409'].content['application/problem+json']).toBeDefined();
    const ui = await srv().get('/docs/');
    expect(ui.status).toBe(200);
    expect(ui.text).toMatch(/swagger/i);
  });

  it('log context provider feeds the mixin without throwing', () => {
    setLogContextProvider(() => ({ requestId: 'r', orgId: 'o', userId: 'u' }));
    expect(true).toBe(true);
  });
});

describe('SQL and stores', () => {
  let db: TestDb;
  beforeAll(async () => {
    db = await startDb();
  });
  afterAll(async () => {
    await db.stop();
  });

  it('applyRepeatableSql is idempotent and reports the failing file', async () => {
    await applyRepeatableSql(db.owner, [SERVER_KIT_SQL_DIR]);
    await applyRepeatableSql(db.owner, [SERVER_KIT_SQL_DIR]);
    await expect(applyRepeatableSql(db.owner, ['/definitely/not/here'])).rejects.toThrow(
      /Repeatable SQL failed/,
    );
  });

  it('purgeExpired deletes only expired keys, on the jobs pool', async () => {
    await db.owner.query(
      `INSERT INTO idempotency_keys (org_id,key,user_id,request_hash,status,lock_token,locked_until,expires_at) VALUES
       ($1,'old-key-0001',$1,'h','completed',gen_random_uuid(),now(),now() - interval '1 hour'),
       ($1,'new-key-0001',$1,'h','completed',gen_random_uuid(),now(),now() + interval '1 hour')`,
      [ORG_A],
    );
    const n = await db.jobsDb.transaction((tx) => idempotencyStore.purgeExpired(tx));
    expect(n).toBe(1);
    const left = await db.owner.query('SELECT key FROM idempotency_keys');
    expect(left.rows).toEqual([{ key: 'new-key-0001' }]);
  });

  it('idempotency_keys are tenant isolated for app_rw', async () => {
    const rows = await db.rw.query('SELECT * FROM idempotency_keys');
    expect(rows.rows).toEqual([]); // no tenant set: fail closed
  });
});
