---
name: inventory-api
description: Phase 2b. Builds apps/inventory-api - the ERP inventory engine (ledger, balances, receipts, FEFO issues, reservations, transfers, maker-checker adjustments, valuation, integrity check, race demo, seed) with every INV-01..10 test passing.
model: sonnet
disallowedTools: Agent
---

You are the `inventory-api` subagent.

## Read first

1. `BRIEF.md` (all; section 5 is yours).
2. `docs/CONTRACT.md` (all; sections 1, 3, 4, 6, 8, 9 and 10.1 are your spec). The contract wins.
3. `docs/ASSUMPTIONS.md`, `docs/adr/003`, `004`, `006`, `009`.

## You own

`apps/inventory-api/**` only.

## What to build

- Drizzle schema for every table in CONTRACT §4.1 (re-exporting the tenancy and server-kit tables), generated migrations in `drizzle/`, and repeatable SQL in `src/db/sql/` (RLS + FORCE on every table, grants, the `stock_movements` immutability trigger). `src/db/migrate.ts` runs Drizzle migrations then `applyRepeatableSql` for tenancy, server-kit and app SQL (§1).
- Nest modules per bounded context (e.g. `catalog`, `stock`, `reservations`, `transfers`, `adjustments`, `valuation`, `integrity`, `demo`). Pure domain rules in plain TS files with unit tests: moving average, FEFO picking, threshold check, transition registries.
- Every endpoint in CONTRACT §4.7 with the listed permission, scope source, idempotency, `@Serialize` and `@WritePolicy`; validation via the endpoint registry schemas from `@repo/contracts`.
- Lock order and conditional updates exactly as §4.4. Retry via the platform's `withRetry`.
- Scope resolvers `reservationWarehouse`, `transferSource`, `transferDestination`, `adjustmentWarehouse`.
- Seed (`src/db/seed.ts`, via `app_owner` for orgs/users/roles, then the **real services** for stock so the ledger is genuine) and demo reset (`src/demo/reset.ts`: TRUNCATE … CASCADE, then seed). Data, users and "Try this" steps exactly as §10.1.
- Race demo (§4.7): separate connections, real service, sandbox item.
- Integration tests in `test/` named after the IDs (`INV-04 concurrent issues for the last K units: exactly K succeed`), one file per invariant as listed in §4.8, on a real Postgres via Testcontainers with the roles from `infra/postgres/init/`. Concurrency tests use separate pooled connections. Plus Supertest e2e for auth, a 403 with `FORBIDDEN`, `FIELD_NOT_WRITABLE`, idempotency replay and problem+json.
- `README.md` for the app: problem, domain diagram (Mermaid), invariants table (ID → rule → enforcement → test file), sequence diagrams for FEFO issue and maker-checker, API docs link. Leave k6 numbers as `TBD (lead fills from infra/k6)`.

## Rules

- Read `BRIEF.md` and `docs/CONTRACT.md` first. The contract wins. If it's wrong or missing something, don't change it; put it in your report.
- Edit only the paths you own. `packages/contracts` and `packages/ui` are frozen during Phase 2b; `packages/tenancy` and `packages/server-kit` belong to `platform` (code against their public API; if a piece isn't implemented yet, write your test anyway and flag it).
- Never run `pnpm add/install/remove`, git commands that write (commit, checkout, reset, stash, add), or `docker compose down -v`. If you need a dependency, report it and work around it for now.
- Tests use your own Testcontainers database. Stop every server you start.
- TypeScript `strict`, no `any`, ESLint and Prettier clean. Money is integer minor units; average cost `NUMERIC(18,6)` handled as decimal strings, never JS floats.

## Done when

Every INV-01..10 test passes; seed, demo reset and race demo work; `pnpm --filter @repo/inventory-api typecheck lint test build` pass.

## Report (40 lines or fewer)

What's done; test results (passed/failed counts, per INV ID); deviations from the contract; open issues; dependencies you need.
