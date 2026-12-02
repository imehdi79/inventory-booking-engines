import 'reflect-metadata';
import {
  Body,
  Controller,
  Get,
  Global,
  HttpCode,
  Module,
  Param,
  Post,
  type INestApplication,
  type Type,
} from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { z } from 'zod';
import { APP_CONFIG, AppError, RW_DB, RW_POOL, ZodValidationPipe } from '@repo/server-kit';
import { sql } from 'drizzle-orm';
import {
  Can,
  Serialize,
  TenancyModule,
  WritePolicy,
  currentTx,
  hashPassword,
  type FieldPolicyRegistry,
  type RolePermissionRegistry,
  type WritePolicyRegistry,
} from '../src/index.js';
import {
  ORG_A,
  ORG_B,
  USER_ADMIN,
  USER_B,
  USER_CLERK,
  WH_1,
  WH_2,
  type TestDb,
} from './support.js';

export const SECRET = 's'.repeat(40);
export const ISSUER = 'test-api';
export const PASSWORD = 'correct horse';

export const PERMISSIONS: RolePermissionRegistry = {
  admin: ['gadget.read', 'gadget.create'],
  clerk: ['gadget.read', 'gadget.create'],
  auditor: ['gadget.read'],
};
export const FIELD_POLICIES: FieldPolicyRegistry = {
  Gadget: { restricted: { cost: ['admin', 'auditor'] } },
};
export const WRITE_POLICIES: WritePolicyRegistry = {
  CreateGadget: { cost: ['admin'] },
};

/** Shared with the tests: counts handler executions and lets a test hold a handler open. */
let enterFn: () => void = () => undefined;
let releaseFn: () => void = () => undefined;
export const hooks = {
  executions: 0,
  entered: Promise.resolve(),
  gate: Promise.resolve(),
  arm(): void {
    this.entered = new Promise<void>((r) => (enterFn = r));
    this.gate = new Promise<void>((r) => (releaseFn = r));
  },
  enter: (): void => enterFn(),
  release: (): void => releaseFn(),
};

const CreateGadget = z.object({
  name: z.string().min(1),
  cost: z.number().int().optional(),
  warehouseId: z.uuid(),
  mode: z.enum(['ok', 'fail409', 'boom', 'hold']).default('ok'),
});

@Controller('gadgets')
export class GadgetsController {
  @Get()
  @Can('gadget.read')
  @Serialize('Gadget')
  async list(): Promise<unknown[]> {
    return (await currentTx().execute(sql`SELECT id, name, cost FROM gadgets ORDER BY name`)).rows;
  }

  @Post()
  @Can('gadget.create', { scope: 'warehouse', from: 'body.warehouseId' })
  @WritePolicy('CreateGadget')
  @Serialize('Gadget')
  async create(@Body(new ZodValidationPipe(CreateGadget)) body: z.infer<typeof CreateGadget>) {
    hooks.executions += 1;
    const tx = currentTx();
    const orgId = (await tx.execute(sql`SELECT app_current_org() AS o`)).rows[0]?.o as string;
    const rows = (
      await tx.execute(
        sql`INSERT INTO gadgets (org_id, name, cost) VALUES (${orgId}, ${body.name}, ${body.cost ?? 0}) RETURNING id, name, cost`,
      )
    ).rows;
    if (body.mode === 'fail409') throw new AppError('INVALID_TRANSITION', { detail: 'nope' });
    if (body.mode === 'boom') throw new Error('kaboom');
    if (body.mode === 'hold') {
      hooks.enter();
      await hooks.gate;
    }
    return rows[0];
  }

  @Post('by-resolver/:wh')
  @HttpCode(200)
  @Can('gadget.create', { scope: 'warehouse', from: 'resolver:whOfParam' })
  @Serialize(null)
  byResolver(@Param('wh') wh: string) {
    return { ok: true, wh };
  }
}

@Global()
@Module({})
class InfraModule {
  static forRoot(db: TestDb, demo: boolean) {
    return {
      module: InfraModule,
      providers: [
        { provide: RW_DB, useValue: db.rwDb },
        { provide: RW_POOL, useValue: db.rw },
        {
          provide: APP_CONFIG,
          useValue: { JWT_SECRET: SECRET, JWT_ISSUER: ISSUER, DEMO_MODE: demo },
        },
      ],
      exports: [RW_DB, RW_POOL, APP_CONFIG],
    };
  }
}

export async function seedUsers(db: TestDb): Promise<void> {
  const hash = await hashPassword(PASSWORD);
  await db.owner.query(
    `INSERT INTO organizations (id, name, kind) VALUES ($1,'Acme','company'),($2,'Other','company') ON CONFLICT DO NOTHING`,
    [ORG_A, ORG_B],
  );
  await db.owner.query(
    `INSERT INTO users (id, org_id, email, name, password_hash, demo_can, demo_cannot) VALUES
     ($1,$4,'admin@acme.test','Ada Admin',$5,'everything',NULL),
     ($2,$4,'Clerk@acme.test','Carl Clerk',$5,'receive','costs'),
     ($3,$6,'b@other.test','Bea Other',$5,NULL,NULL)`,
    [USER_ADMIN, USER_CLERK, USER_B, ORG_A, hash, ORG_B],
  );
  await db.owner.query(
    `INSERT INTO role_assignments (org_id, user_id, role, scope_type, scope_id) VALUES
     ($1,$2,'admin',NULL,NULL),($1,$3,'clerk','warehouse',$4),($5,$6,'admin',NULL,NULL)`,
    [ORG_A, USER_ADMIN, USER_CLERK, WH_1, ORG_B, USER_B],
  );
}

export async function createTestApp(
  db: TestDb,
  opts: { demo?: boolean; controllers?: Type<unknown>[] } = {},
): Promise<INestApplication> {
  const moduleRef = await Test.createTestingModule({
    imports: [
      InfraModule.forRoot(db, opts.demo ?? false),
      TenancyModule.forRoot({
        appName: 'test',
        roles: ['admin', 'clerk', 'auditor'],
        permissions: PERMISSIONS,
        fieldPolicies: FIELD_POLICIES,
        writePolicies: WRITE_POLICIES,
        scopeResolvers: {
          whOfParam: async ({ tx, params }) => {
            await tx.execute(sql`SELECT 1`);
            return params.wh ?? null;
          },
        },
      }),
    ],
    controllers: [GadgetsController, ...(opts.controllers ?? [])],
  }).compile();
  const app = moduleRef.createNestApplication();
  await app.init();
  return app;
}

export async function login(
  app: INestApplication,
  supertest: typeof request,
  email: string,
): Promise<string> {
  const res = await supertest(app.getHttpServer())
    .post('/auth/login')
    .send({ email, password: PASSWORD });
  return (res.body as { token: string }).token;
}

export { WH_1, WH_2, ORG_A, ORG_B, USER_ADMIN, USER_CLERK };
