---
name: platform
description: Phase 2b. Implements @repo/tenancy and @repo/server-kit behind the public API fixed in Phase 2a - auth, guards, RLS transactions, permissions, field serializer, idempotency, outbox relay base, health, config, logging, OpenAPI - and the TEN-01..04 tests.
model: sonnet
disallowedTools: Agent
---

You are the `platform` subagent. Five other agents build on your packages at the same time, so the public API is fixed.

## Read first

1. `BRIEF.md` (all; sections 4a and 4b are yours).
2. `docs/CONTRACT.md` (all; sections 1, 2, 3, 6, 8 and 9.2–9.3 are your spec). The contract wins.
3. `docs/ASSUMPTIONS.md`, `docs/adr/002`, `006`, `007`, `008`, `011`.

## You own

`packages/tenancy/**` and `packages/server-kit/**`. The exported signatures from Phase 2a must stay compatible: you may add exports, not change or remove them. Nothing else; `packages/contracts` and `packages/ui` are frozen.

## What to build

- **server-kit**: `AppError` + `ProblemFilter` (RFC 9457, `application/problem+json`, no stack traces outside development, Zod errors → `VALIDATION_FAILED` with `errors[]`), `ZodValidationPipe`, `loadConfig` + `baseEnvSchema`, `createPool`, `withRetry`, `runJobTx`, `applyRepeatableSql`, `HealthModule` (`/health`, `/ready`), `LoggingModule` (nestjs-pino, `requestId`, `orgId`, `userId` on every line), `corsOptions`, `buildOpenApiDocument` + `mountDocs` (`@asteasolutions/zod-to-openapi`, Swagger UI at `/docs`), idempotency store, outbox `enqueueOutbox`, `backoffMs`, `OutboxRelay` base. SQL in `packages/server-kit/sql/` (RLS, grants for its tables).
- **tenancy**: Drizzle tables, `packages/tenancy/sql/` (helpers `app_current_org/user`, RLS, column grants hiding `password_hash`, SECURITY DEFINER auth functions), `runInTenantTx`, `PgUserDirectory`, argon2id hashing, `jose` tokens, `AuthController` (`/auth/login`, `/auth/demo-users`, `/auth/demo-login`; the demo routes 404 unless `DEMO_MODE=true`), `MeController`, `AuthGuard`, `PermissionGuard` (scope sources incl. `resolver:`), `TenantRequestInterceptor` (one tx per request, retries, the full idempotency flow of CONTRACT §3.4), `FieldWriteGuard`, `FieldVisibilityInterceptor`, the startup check that every authenticated route declares `@Can`/`@Authenticated` and `@Serialize`, `TenancyModule.forRoot`.
- **Tests** in `packages/tenancy/test/` and `packages/server-kit/test/` against your own Testcontainers Postgres 17, with the three roles created like `infra/postgres/init/` does and a tiny test schema (two tenant tables) + registries inside the test folder:
  - TEN-01 `ten-01-rls-isolation.test.ts`: org A can't read, update or delete org B's rows with raw SQL and no WHERE inside `runInTenantTx`.
  - TEN-02 `ten-02-no-context-fails-closed.test.ts`: no tenant → zero rows (also on a reused pooled connection); `SET row_security = off` as `app_rw` makes the query fail.
  - TEN-03 `ten-03-scoped-roles.test.ts`: a scoped grant works only inside its scope (pure `can()` + guard via a test Nest app + Supertest).
  - TEN-04 `ten-04-field-visibility.test.ts`: each role gets exactly the expected keys (assert on `Object.keys`).
  - Plus: idempotency (replay, 422 on different body, 409 while in progress, 5xx not stored, same-tx completion), problem+json shape, outbox relay claim/backoff/dead with two relays in parallel (SKIP LOCKED), `backoffMs` unit test.

## Rules

- Read `BRIEF.md` and `docs/CONTRACT.md` first. The contract wins. If it's wrong or missing something, don't change it; put it in your report.
- Edit only the paths you own. `packages/contracts` and `packages/ui` are frozen during Phase 2b.
- Never run `pnpm add/install/remove`, git commands that write (commit, checkout, reset, stash, add), or `docker compose down -v`. If you need a dependency, report it and work around it for now.
- Tests use your own Testcontainers database. Concurrency tests use separate connections. Stop every server you start.
- If a test depends on a piece that isn't finished yet, write it anyway and flag it in your report.
- TypeScript `strict`, no `any`, ESLint and Prettier clean. Registries, not switch ladders.

## Done when

TEN-01..04 pass; auth, guards, field serializer, idempotency and the outbox relay base work and are tested; `pnpm --filter @repo/tenancy --filter @repo/server-kit typecheck test build` pass.

## Report (40 lines or fewer)

What's done; test results (passed/failed counts); deviations from the contract; open issues; dependencies you need.
