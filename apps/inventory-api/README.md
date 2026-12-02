# Inventory Engine API

NestJS + Drizzle + PostgreSQL service for multi-warehouse stock. It keeps an append-only ledger, a moving-average cost, FEFO lot picking, reservations, transfers and maker-checker adjustments. Every tenant row is isolated by Postgres row-level security.

The problem it solves: two people issuing the last 10 units at the same moment must not both succeed, stock numbers must be provably equal to the ledger, and clerks must never see costs. Each of those is enforced in the database or a single code path, then proven by a test.

Port `4101` locally. API docs: Swagger UI at `/docs`, OpenAPI JSON at `/docs/openapi.json` (generated from `inventoryEndpoints` in `@repo/contracts`). Error catalogue: [`docs/errors.md`](../../docs/errors.md). Design: [`docs/CONTRACT.md`](../../docs/CONTRACT.md) section 4, ADR-003, 004, 006, 009.

## Domain

```mermaid
erDiagram
  items ||--o{ lots : has
  items ||--o{ stock_balances : "per warehouse"
  warehouses ||--o{ stock_balances : holds
  lots ||--o{ stock_lot_balances : "per warehouse"
  items ||--o{ stock_movements : "ledger (append-only)"
  items ||--o{ reservations : "reserved at a warehouse"
  items ||--o{ transfers : "A to B, in transit"
  transfers ||--o{ transfer_lots : "lots picked at ship"
  items ||--o{ adjustments : "maker-checker"
```

`stock_balances` and `stock_lot_balances` are projections written in the same transaction as each movement. `items.qty_on_books` is on hand everywhere plus in transit.

## Invariants

| ID     | Rule                                                   | Enforced by                                               | Test                                                    |
| ------ | ------------------------------------------------------ | --------------------------------------------------------- | ------------------------------------------------------- |
| INV-01 | `on_hand >= 0`, `reserved >= 0`, `reserved <= on_hand` | CHECK constraints + conditional updates                   | `test/inv-01-balances-never-negative.test.ts`           |
| INV-02 | Projections = sum of the ledger                        | same-tx projection updates; integrity check               | `test/inv-02-balances-match-ledger.test.ts`             |
| INV-03 | Movements immutable                                    | grants (INSERT/SELECT) + trigger                          | `test/inv-03-movements-immutable.test.ts`               |
| INV-04 | N concurrent issues for the last K: exactly K win      | item lock + conditional update, separate connections      | `test/inv-04-concurrent-issues.test.ts`                 |
| INV-05 | FEFO; expired never issued                             | `pickFefo` + lot locks in expiry order                    | `test/inv-05-fefo.test.ts`, `src/domain/domain.test.ts` |
| INV-06 | Requester can't approve own adjustment                 | service check + DB CHECK                                  | `test/inv-06-maker-checker.test.ts`                     |
| INV-07 | Transfers conserve quantity                            | transfer_out/in movements, in transit = shipped transfers | `test/inv-07-transfer-conservation.test.ts`             |
| INV-08 | Same key, never two movements                          | idempotency claim + same-tx completion                    | `test/inv-08-idempotent-movements.test.ts`              |
| INV-09 | Clerk scoped to A can't move stock in B                | PermissionGuard scope (+ resolvers)                       | `test/inv-09-scoped-clerk.test.ts`                      |
| INV-10 | No cost keys for clerk/sales                           | field serializer                                          | `test/inv-10-cost-fields-hidden.test.ts`                |

Also: `test/e2e-http.test.ts` (auth, 401/403, `FIELD_NOT_WRITABLE`, validation, problem+json) and `test/seed-and-demo.test.ts` (seed, the five "Try this" steps, race demo, reset).

## Concurrency

Lock order in every transaction: document row (reservation, transfer, adjustment) → `items` row → `stock_balances` → `stock_lot_balances` ordered by `(expiry_date, lot_id)`. Balance changes are conditional updates (`WHERE on_hand - reserved >= q`); zero rows means `INSUFFICIENT_STOCK`. READ COMMITTED, retry on `40001`/`40P01` via `withRetry`.

```mermaid
sequenceDiagram
  participant C as Client
  participant API as POST /issues
  participant DB as Postgres
  C->>API: qty 30, Idempotency-Key
  API->>DB: claim key (own tx)
  API->>DB: BEGIN, set org/user, lock items row
  API->>DB: UPDATE stock_balances ... WHERE on_hand - reserved >= 30
  API->>DB: lock lots by (expiry, id), skip expired, pick greedily
  API->>DB: UPDATE lot balances, INSERT movement per lot
  API->>DB: store response, COMMIT (effect + key together)
  API-->>C: 201 picks [L-NEAR x30]
```

```mermaid
sequenceDiagram
  participant K as Clerk Carl
  participant M as Manager Marco
  participant API
  K->>API: POST /adjustments (-40 COF-1KG, 740 EUR > 500 EUR)
  API-->>K: 201 pending_approval (no stock moved)
  K->>API: POST /adjustments/:id/approve
  API-->>K: 403 FORBIDDEN (clerk role)
  M->>API: POST /adjustments/:id/approve
  API->>API: lock adjustment, check transition, requester != approver
  API->>API: lock item, remove from lot, append movement
  API-->>M: 200 approved
```

## Run

```bash
cp .env.example .env            # needs the compose Postgres (infra/)
pnpm db:migrate                 # Drizzle migrations, then tenancy, server-kit and app SQL
pnpm db:seed                    # DEMO_MODE=true only; password demo-pass-2026
pnpm dev
pnpm demo:reset                 # TRUNCATE everything, seed again (nightly job)
pnpm test                       # Testcontainers: needs Docker
```

The migration folder and `src/db/sql/` must be present at run time (the Docker image copies both). Seed volumes are sized for about 50 runs a day of each "Try this" step.

## Performance

Scenario: 100 issues of 1 unit for the last 20 units of one item in one warehouse.

Measured on 2026-12-02 against the local stack (both APIs on one Windows 11 dev machine, Postgres 17 in Docker) with `node infra/k6/run.mjs inventory` (grafana/k6 2.4.0), 100 concurrent requests, each with its own `Idempotency-Key`:

| Succeeded | Expected | Rejected (409) | Unexpected | p95 latency |
| --------- | -------- | -------------- | ---------- | ----------- |
| 20        | 20       | 80             | 0          | 589 ms      |

Latency depends on the machine; the counts are the invariant. The integrity check stayed green afterwards.

## Known limits

- One average cost per item per company, one currency (A-02). Items serialise on the item lock (A-06), so a hot item handles one movement at a time.
- Reservations are not per lot (A-03): a fulfil can fail with `INSUFFICIENT_STOCK` if the remaining lots expired meanwhile.
- The integrity check reads one SQL statement (one snapshot) instead of opening a REPEATABLE READ transaction, which gives the same consistency inside the request transaction.
