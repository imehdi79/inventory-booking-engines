# ERP Inventory Engine + Hotel Booking Engine

[![CI](https://github.com/imehdi79/resume_projects/actions/workflows/ci.yml/badge.svg)](https://github.com/imehdi79/resume_projects/actions/workflows/ci.yml)

An open-source reference implementation of two concurrency-heavy backends in one TypeScript monorepo: an ERP inventory engine (ledger, lots with expiry, reservations, transfers, maker-checker adjustments) and a hotel booking engine (ARI, agency allotments, holds with a TTL, idempotent confirm, an outbox to a mock channel manager). Both enforce their invariants in Postgres (row-level security, constraints, row locks in a fixed order) and prove them with tests.

## Demos

| App              | Web                                      | API docs                                     |
| ---------------- | ---------------------------------------- | -------------------------------------------- |
| Inventory Engine | https://inventory-engine.pages.dev (TBD) | https://inventory-api.mehdify.com/docs (TBD) |
| Booking Engine   | https://booking-engine.pages.dev (TBD)   | https://booking-api.mehdify.com/docs (TBD)   |

Open the web app and pick a demo user on the "Log in as…" screen; each one says what it can and can't do, and a "Try this" panel walks through five steps. The password for every demo user is `demo-pass-2026`. Demo data resets nightly at 03:00 UTC.

| Inventory: a clerk never sees costs                                | Booking: an agent sees sell prices only, with the reason for each unavailable room |
| ------------------------------------------------------------------ | ---------------------------------------------------------------------------------- |
| ![Stock as a clerk](docs/media/inventory-stock-clerk-no-costs.png) | ![Search as an agent](docs/media/booking-search-agent-sell-only.png)               |

More screenshots in [docs/media/](docs/media/).

## Architecture

```mermaid
flowchart LR
  subgraph Cloudflare Pages
    IW[inventory-web]
    BW[booking-web]
  end
  subgraph VPS behind Traefik
    IA[inventory-api :4101]
    BA[booking-api :4102]
    PG[(Postgres 17<br/>inventory + booking DBs<br/>RLS, 3 roles)]
  end
  IW --> IA
  BW --> BA
  IA --> PG
  BA --> PG
  BA -- outbox, HMAC webhook --> MC[mock channel inbox]
```

Each API is a NestJS modular monolith with one database. `app_rw` serves requests under row-level security (one transaction per request, tenant set with `set_config(..., true)`), `app_jobs` runs the background jobs (sweeper, allotment release, outbox relay) on its own pool, and `app_owner` only migrates and seeds ([ADR-002](docs/adr/002-rls-and-three-database-roles.md)).

## Shared packages

- `@repo/contracts`: Zod schemas, error codes ([docs/errors.md](docs/errors.md)), permissions, field policies, endpoint registry (also used for OpenAPI and the web clients).
- `@repo/tenancy`: organisations, users, roles, JWT auth, RLS transactions, scoped permissions, field-level visibility, the idempotent request pipeline.
- `@repo/server-kit`: problem+json errors, idempotency store, transactional outbox and relay, health, config, logging, OpenAPI.
- `@repo/ui`: Mantine theme, app shell, "Log in as" switcher, "Try this" panel, API client with `Idempotency-Key` handling.

## Invariants

Every invariant has an integration test named after its ID, on a real Postgres 17 (Testcontainers). Concurrency tests use separate connections.

| ID         | Rule                                                                                                  |
| ---------- | ----------------------------------------------------------------------------------------------------- |
| TEN-01..04 | RLS isolates orgs even for raw SQL; no tenant means zero rows; scoped roles; per-role response fields |
| INV-01..03 | Balances never negative; balances = Σ ledger; the ledger is append-only at the database level         |
| INV-04     | N concurrent issues for the last K units: exactly K succeed                                           |
| INV-05..10 | FEFO; maker-checker; transfers conserve quantity; one key, one movement; scoped clerk; no cost fields |
| BKG-01..03 | No overbooking; counters = Σ bookings; an agency never consumes another agency's allotment            |
| BKG-04..07 | Expired holds release rooms; confirm retried after a timeout charges once; legal transitions; outbox  |
| BKG-08..11 | Restrictions; cancellation penalty at the property's local date; booking isolation; field visibility  |

Full tables with the enforcement mechanism and test file: [inventory-api](apps/inventory-api/README.md), [booking-api](apps/booking-api/README.md).

`pnpm test` on 2026-12-02: 266 tests passed, 0 failed (contracts 48, ui 2, tenancy 55, server-kit 33, inventory-api 58, booking-api 68, booking-web 2).

## Contention results (k6)

Measured on 2026-12-02 against the local stack (both APIs on one Windows 11 dev machine, Postgres 17 in Docker), with `node infra/k6/run.mjs all` (grafana/k6 2.4.0). Each scenario fires 100 concurrent requests with their own `Idempotency-Key` at one hot row:

| Scenario                                      | Succeeded        | Rejected (409) | Unexpected | p95 latency |
| --------------------------------------------- | ---------------- | -------------- | ---------- | ----------- |
| Inventory: 100 issues for the last 20 units   | 20 (expected 20) | 80             | 0          | 589 ms      |
| Booking: 100 holds for the last 3 suite rooms | 3 (expected 3)   | 97             | 0          | 728 ms      |

The integrity check stayed green afterwards. Latency depends on the machine; the counts are the point.

## Run locally

Needs Node 24, pnpm 10 and Docker.

```bash
pnpm install
pnpm build
docker compose -f infra/docker-compose.yml up -d postgres   # Postgres on localhost:15432
cp apps/inventory-api/.env.example apps/inventory-api/.env
cp apps/booking-api/.env.example apps/booking-api/.env
pnpm db:migrate && pnpm db:seed
pnpm dev                                                     # APIs on 4101/4102, web on 5173/5174
```

Or everything in containers: `docker compose -f infra/docker-compose.yml up --build` (see [infra/DEPLOY.md](infra/DEPLOY.md) for seeding). Ports avoid the TCP ranges Windows reserves on the dev machine ([A-25](docs/ASSUMPTIONS.md)).

| Command                                    | What it does                                     |
| ------------------------------------------ | ------------------------------------------------ |
| `pnpm test`                                | Unit and integration tests (needs Docker)        |
| `pnpm --filter @repo/inventory-web e2e`    | Playwright smoke test against MSW mocks          |
| `pnpm --filter @repo/booking-web e2e:real` | Playwright against the running local stack       |
| `node infra/k6/run.mjs all`                | k6 contention scenarios against the running APIs |
| `pnpm demo:reset`                          | Truncate and re-seed both demo databases         |

## Stack

TypeScript (strict), Node 24, NestJS, Drizzle ORM, PostgreSQL 17, Zod 4, React 19, Vite, React Router, TanStack Query, Zustand, Mantine, MSW, Turborepo, pnpm, Vitest, Testcontainers, Supertest, Playwright, k6, Docker, Traefik, Cloudflare Pages, GitHub Actions.

## Architecture decisions

See [docs/adr/](docs/adr/README.md). Contract: [docs/CONTRACT.md](docs/CONTRACT.md). Assumptions: [docs/ASSUMPTIONS.md](docs/ASSUMPTIONS.md).

1. [Modular monolith and shared packages](docs/adr/001-modular-monolith-and-shared-packages.md)
2. [RLS and three database roles](docs/adr/002-rls-and-three-database-roles.md)
3. [Ledger and projection](docs/adr/003-ledger-and-projection.md)
4. [Concurrency and lock ordering](docs/adr/004-concurrency-and-lock-ordering.md)
5. [Holds with TTL and sweeper](docs/adr/005-holds-with-ttl-and-sweeper.md)
6. [Idempotency semantics](docs/adr/006-idempotency-semantics.md)
7. [Transactional outbox](docs/adr/007-transactional-outbox.md)
8. [Field policies in the app layer](docs/adr/008-field-policies-in-app-layer.md)
9. [Moving average vs FIFO](docs/adr/009-moving-average-vs-fifo.md)
10. [Drizzle vs Prisma](docs/adr/010-drizzle-vs-prisma.md)
11. [Bearer tokens vs cookies](docs/adr/011-bearer-tokens-vs-cookies.md)

## Out of scope

Real payment gateways, GDS and channel-manager integrations, email, currency conversion, accounting postings, purchase orders and suppliers, bin locations, partial transfer receipts, booking changes (new dates), overbooking policies, i18n, native mobile apps. Known gaps are listed in [docs/ASSUMPTIONS.md](docs/ASSUMPTIONS.md) (for example A-27: a charge whose hold expired before the retry is not refunded).

## Author

Mehdi Rezaei: [LinkedIn](https://linkedin.com/in/imehd-i79) · [GitHub](https://github.com/imehdi79)
