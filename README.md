# ERP Inventory Engine + Hotel Booking Engine

[![CI](https://github.com/imehdi79/erp-crs-engines/actions/workflows/ci.yml/badge.svg)](https://github.com/imehdi79/erp-crs-engines/actions/workflows/ci.yml)

An open-source reference implementation of two concurrency-heavy backends in one TypeScript monorepo: an ERP inventory engine (ledger, lots, reservations, transfers, maker-checker) and a hotel booking engine (ARI, allotments, holds with TTL, idempotent confirm, outbox to a mock channel manager). Both enforce their invariants in Postgres and prove them with tests.

## Live demos

| App | Web | API docs | Log in as |
| --- | --- | --- | --- |
| Inventory Engine | TBD | TBD | TBD (demo users on the login screen; password `demo-pass-2026`) |
| Booking Engine | TBD | TBD | TBD (demo users on the login screen; password `demo-pass-2026`) |

Demo data resets nightly at 03:00 UTC.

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

## Shared packages and invariants

- `@repo/contracts`: Zod schemas, error catalogue, endpoint definitions.
- `@repo/tenancy`: orgs, users, roles, row-level security.
- `@repo/server-kit`: request pipeline, idempotency, outbox, field policies.
- `@repo/ui`: shared React components.

Invariants (INV-xx, BKG-xx, TEN-xx) are listed per app and each has a named test. Summary: TBD.

## Run locally

```bash
pnpm install
docker compose -f infra/docker-compose.yml up --build   # Postgres + both APIs (4101, 4102)
pnpm dev                                                 # web apps on 5173 and 5174
```

Contention tests (k6 through Docker): `node infra/k6/run.mjs all`. Results: TBD.

## Stack

TypeScript, Node 24, NestJS, Drizzle, Postgres 17, Zod, React, Mantine, Vite, Turborepo, pnpm, Vitest, Testcontainers, Playwright, k6, Docker, Traefik, Cloudflare Pages.

## Architecture decisions

See [docs/adr/](docs/adr/README.md):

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

TBD (copy from BRIEF section 12).

## Author

Mehdi Rezaei: [LinkedIn](https://linkedin.com/in/imehd-i79) · [GitHub](https://github.com/imehdi79)
