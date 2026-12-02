# BRIEF: ERP Inventory Engine + Hotel Booking Engine

This is the spec for Claude Code. The lead (Opus) designs and integrates; Sonnet subagents build in parallel. Read all of it before doing anything; it wins over your own defaults.

## 0. Context

- I'm Mehdi Rezaei, a senior full-stack engineer (TypeScript, NestJS, React, PostgreSQL). My CV says I built a modular ERP (finance, inventory, HR) and the backend of a hotel CRS/OTA (availability, pricing, inventory). Those systems are private or were cancelled before launch, so there is nothing public to show.
- This repo is the public evidence: two small but deep systems plus the multi-tenancy and permissions layer they share.
  1. **Inventory Engine (ERP):** stock ledger, reservations, multi-warehouse transfers, lots with expiry, valuation.
  2. **Hotel Booking Engine (CRS):** availability, rates and restrictions, agency allotments, and a booking engine (hold → confirm → cancel).
  3. **Tenancy & permissions (shared):** Postgres RLS isolation, scoped roles, field-level visibility.
- Audience: hiring managers and senior engineers at European product companies. They spend about two minutes in the demo and five in the README and code. Optimise for the hard parts being correct, proven by tests, easy to see in the demo, and honestly documented.
- Depth over breadth. Every feature exists to demonstrate a rule (an invariant). If it doesn't, cut it (see section 12).

## 1. Hard rules

- Write everything from scratch in this repo.
- Honest docs: no invented users, customers, production usage or metrics. Every number in a README comes from a test or k6 run in this repo, with the command to reproduce it. Call the project an "open-source reference implementation".
- Seed data is fictional: invent clearly made-up company, hotel and agency names; no real brands.
- Never commit secrets. `.env` files are git-ignored; commit `.env.example` only.
- TypeScript `strict` everywhere, no `any`. ESLint and Prettier clean.
- Clear code over clever code: pure functions for domain rules, registries instead of switch ladders, small modules.
- Money is integer minor units plus a currency code, never floats. Average cost is `NUMERIC(18,6)`, rounded only when presented or posted.
- Timestamps are `timestamptz`. Hotel nights and lot expiry dates are `date`. "Today" for a hotel uses the property's time zone.
- Root scripts must work on Windows, macOS and Linux (Node scripts, not bash).

## 2. Stack (fixed)

| Area | Choice |
|---|---|
| Monorepo | pnpm workspaces + Turborepo, Node.js current LTS, packages named `@repo/*` |
| APIs | NestJS, one app per system, modular monolith (one Nest module per bounded context) |
| Database | PostgreSQL 17+, one database per app. Drizzle ORM + drizzle-kit migrations; RLS policies, triggers and grants in hand-written SQL migrations; `pg` pool |
| Contracts | Zod schemas in `@repo/contracts`, shared by APIs and web apps. OpenAPI generated from them, Swagger UI at `/docs` (pick a maintained library that supports the installed Zod major version) |
| Auth | JWT via `jose`; passwords hashed with `@node-rs/argon2` (argon2id) |
| Jobs | In-process intervals (`@nestjs/schedule`) with Postgres locking (`FOR UPDATE SKIP LOCKED`). No Redis |
| Logging | `nestjs-pino`, request id and org id on every line |
| Tests | Vitest (with `unplugin-swc` for Nest decorator metadata), `@testcontainers/postgresql`, Supertest, Playwright (web smoke), k6 via the `grafana/k6` Docker image |
| Web | React 19 + Vite + TypeScript, React Router (SPA, `createBrowserRouter`), TanStack Query, Zustand, Mantine (core, dates, notifications, form), MSW for mocks |
| Infra | Multi-stage Docker images (`turbo prune --docker`), docker compose, Traefik on my VPS (APIs), Cloudflare Pages (web apps), GitHub Actions |

## 3. Repo layout

```
apps/
  inventory-api/     NestJS, port 3001
  booking-api/       NestJS, port 3002
  inventory-web/     React + Vite, port 5173
  booking-web/       React + Vite, port 5174
packages/
  contracts/         Zod schemas + types for both APIs: DTOs, enums, error codes, permission names
  tenancy/           tenancy tables, auth, request context, RLS transactions, permissions, field policies
  server-kit/        problem+json errors, idempotency, outbox (table + relay), health, config
  ui/                Mantine theme, app shell, "Log in as" switcher, "Try this" panel, API client
  config/            tsconfig / eslint / prettier presets
infra/               compose files, docker/ (all Dockerfiles), Postgres init, k6 scripts, demo reset, deploy script
docs/                CONTRACT.md, adr/, ASSUMPTIONS.md, media/
.claude/agents/      subagent definitions
```

## 4a. Shared: tenancy & permissions (`@repo/tenancy`)

**Model**
- Every business row has `org_id`. Organisations have a `kind`: `company` (inventory), `hotel_group` or `agency` (booking).
- The tables `organizations`, `users` and `role_assignments` (user, role, optional scope `{ type, id }`) are defined once in this package and included in each app's migrations.

**Auth**
- `POST /auth/login` (email + password). Only when `DEMO_MODE=true`: `GET /auth/demo-users` (users with a one-line description of what each can and can't do) and `POST /auth/demo-login { userId }`. Both logins return a JWT valid for 1 hour.
- Guards verify the JWT on every route except `/health`, `/ready`, `/docs` and `/auth/*`.
- The controllers live in the package; each app implements a small `UserDirectory` interface.

**Database roles and RLS (defense in depth)**
- `app_owner` owns the tables and has BYPASSRLS. It's used only by migrations, seeds and the demo reset.
- `app_rw` handles requests: LOGIN, not superuser, not owner, NOBYPASSRLS. On `stock_movements` and `booking_events` it has INSERT and SELECT only.
- `app_jobs` has BYPASSRLS and only the grants the background jobs need (sweeper, outbox relay, allotment release). It uses a separate pool, which request handlers never use.
- Every tenant table has `ENABLE` and `FORCE ROW LEVEL SECURITY`.
- Each request runs inside `runInTenantTx(ctx, fn)`: one transaction that calls `set_config('app.org_id', …, true)` and `set_config('app.user_id', …, true)`. Settings scoped to the transaction are safe with a connection pool.
- Policies use `nullif(current_setting('app.org_id', true), '')::uuid`. A pooled connection returns `''` after its first use, and `''::uuid` throws. With no tenant set, queries return zero rows (fail closed).
- Booking app:
  - A booking is visible to the hotel group that owns the property and to the agency that made it (two policy conditions on one row; field policies decide what each side sees).
  - Agencies can read, but not write, the properties, room types and ARI of hotels they have a contract with. They never see another agency's contract.

**Permissions**
- Permission names are constants in `@repo/contracts` (`stock.issue`, `stock.adjust.approve`, `ari.write`, `booking.cancel`, …). Each app has a registry mapping roles to permissions; no switch statements.
- Role assignments can be scoped, for example `clerk` on warehouse X. Endpoints declare the permission and where the scope id comes from: `@Can('stock.issue', { scope: 'warehouse', from: 'body.warehouseId' })`.
- A denial returns 403 problem+json with `code: FORBIDDEN` and is logged.

**Field-level visibility**
- A field-policy registry per resource and role. Responses pass through a serializer that removes hidden keys (it doesn't null them), so nothing leaks to the browser.
- Writing a field the caller can't write returns 403 `FIELD_NOT_WRITABLE`.
- Write an ADR on why field rules live in the app layer instead of Postgres column privileges.

**Must-have tests**
- TEN-01: org A can't read, update or delete org B's rows, even with raw SQL with no WHERE clause inside `runInTenantTx`. This proves RLS does the work.
- TEN-02: no tenant context → zero rows. `app_rw` can't bypass RLS: `SET row_security = off` makes the query fail.
- TEN-03: a scoped role works only inside its scope.
- TEN-04: every role sees exactly the fields in the visibility matrix (assert on response keys).

## 4b. Shared: server-kit (`@repo/server-kit`) and API conventions

- REST + JSON (camelCase), OpenAPI at `/docs`. Long lists (ledger, bookings, outbox log) use cursor pagination.
- **Errors:** RFC 9457 problem+json `{ type, title, status, detail, code, instance, errors? }`. The `code` values are stable and listed in `@repo/contracts`. No stack traces outside development.
- **Idempotency:** every state-changing POST requires an `Idempotency-Key`. Keys are stored per (org, key) with a hash of the request.
  - Same key + same body → the stored status and body are replayed.
  - Same key + different body → 422 `IDEMPOTENCY_KEY_REUSED`.
  - A duplicate arriving while the first request is still running → 409 `REQUEST_IN_PROGRESS`.
  - 5xx responses are not stored, so a retry re-executes. Keys expire after 24 hours.
- **Outbox:** a table plus a relay base. The relay claims a batch with `FOR UPDATE SKIP LOCKED`, delivers it, retries with exponential backoff, and marks an event `dead` after the maximum number of attempts. It runs on the `app_jobs` pool.
- **Health:** `/health` (liveness) and `/ready` (database check).
- **Config:** env vars are validated with Zod at startup; the app refuses to start with bad config.

## 5. Inventory Engine (ERP)

**Demo tenants:** two fictional companies. The main one has 2 warehouses and about 12 items, some of them lot-tracked with expiry dates. The second exists to prove isolation.

**Roles**

| Role | Can do |
|---|---|
| `admin` | everything in the company |
| `warehouse_manager` (scoped to a warehouse) | all stock operations there; approves adjustments, but not their own |
| `clerk` (scoped to a warehouse) | receive, issue, ship and receive transfers, request adjustments there; never sees costs |
| `sales` | create, fulfil and release reservations; sees availability, not costs |
| `auditor` | read-only on everything, including costs, the ledger and the integrity check |

**Features**
- **Items and warehouses:** items have a SKU, name, unit, a lot-tracked flag and a reorder point per warehouse.
- **Stock ledger:** `stock_movements` is append-only. `app_rw` has INSERT and SELECT only, and a trigger rejects UPDATE and DELETE. Movement types are receipt, issue, transfer_out, transfer_in and adjustment. Corrections are new movements.
- **Balances:** a projection per (item, warehouse, lot) and per (item, warehouse), holding `on_hand` and `reserved`. It's updated in the same transaction as the movement, and `available = on_hand − reserved`. CHECK constraints: `on_hand >= 0`, `reserved >= 0`, `reserved <= on_hand`.
- **Receive:** quantity, unit cost, and lot code + expiry for lot-tracked items. A receipt updates the item's moving weighted-average cost (company-wide).
- **Reservations** (from a sales-order reference):
  - Reserve if available ≥ qty, otherwise 409 `INSUFFICIENT_STOCK`.
  - Release, or fulfil: issue and un-reserve in one transaction.
- **Issue:** picks lots by FEFO (earliest expiry first, expired lots never) and may split across lots. The response shows the picks.
- **Transfers:** ship, then receive at the destination, or cancel before receipt. While shipped, stock is in transit: it's valued, but not available anywhere. Lots travel with the stock.
- **Adjustments (maker-checker):**
  - Small adjustments post immediately: |qty × average cost| ≤ the company threshold, €500 by default.
  - Larger ones wait for approval by a `warehouse_manager` or `admin` who isn't the requester; otherwise 409 `APPROVER_SAME_AS_REQUESTER`.
- **Valuation:** stock value per warehouse plus in transit, for `admin` and `auditor` only.
- **Integrity check:** rebuild balances from the ledger and compare them with the projection. It must always pass.
- **Low stock:** items below their reorder point, per warehouse.
- **Race demo** (`DEMO_MODE` only): `POST /demo/race { attempts ≤ 100, units }`.
  - Creates a sandbox item and fires concurrent issues through the real service on separate connections.
  - Returns each attempt's outcome and latency, then cleans up.

**Concurrency:** use conditional updates, and take row locks in one fixed order (totals row, then lots by expiry and id) so transactions can't deadlock. Retry a transaction up to 3 times on `40001`/`40P01`.

**Invariants** (each gets a test named after its ID)
- INV-01 `on_hand` is never negative and `reserved` never exceeds it.
- INV-02 Balances always equal the sum of ledger movements.
- INV-03 Movements are immutable: UPDATE and DELETE fail at the database level.
- INV-04 N concurrent issues for the last K units → exactly K succeed.
- INV-05 FEFO: the earliest-expiry lot goes first; expired lots are never issued.
- INV-06 A large adjustment can't be approved by its requester.
- INV-07 Transfers conserve quantity: what leaves the source arrives at the destination and is in transit in between.
- INV-08 The same `Idempotency-Key` never creates two movements.
- INV-09 A clerk scoped to warehouse A can't move stock in warehouse B.
- INV-10 Cost fields are absent from responses for `clerk` and `sales`.

**Screens (inventory-web)**
1. **Log in as…:** each demo user with one line on what they can and can't do, plus a "Try this" panel with 4–5 guided steps.
2. **Stock overview:** item × warehouse with on hand, reserved, available and a low-stock badge. Cost and value columns appear only when allowed.
3. **Item detail:** the ledger with a running balance, lots with expiry, reservations.
4. **Operations:** receive, issue (shows the FEFO picks), transfer ship and receive, adjustment request.
5. **Approvals queue.**
6. **Valuation** (admin and auditor).
7. **Integrity check:** green or red.
8. **Race demo:** e.g. 50 attempts drawn as dots, exactly K of them green.

## 6. Hotel Booking Engine (CRS)

**Demo tenants:**
- One hotel group with 2 properties. Each has 3–4 room types and ARI for about 120 days from today.
- Two agencies: one with an allotment contract, one free-sale only.
- A second hotel group for isolation tests.

**Roles**

| Side | Role | Can do |
|---|---|---|
| hotel | `hotel_admin` | everything for the group's properties |
| hotel | `revenue_manager` | ARI, contracts and allotments; sees net amounts |
| hotel | `front_desk` | bookings and guests; no money fields at all |
| agency | `agency_manager` | books and cancels; sees net, sell and margin |
| agency | `agency_agent` | books; sees the sell price only |

The hotel never sees an agency's sell price or margin.

**ARI and pricing**
- Inventory per room type per night: total rooms, sold, held, stop-sell.
- Rate plans:
  - `BAR`, flexible: free cancellation until 2 days before arrival, then the first night is charged.
  - `NONREF`, non-refundable, derived from BAR at −10%. A derived plan stores a rule, not prices.
- Nightly prices and restrictions per rate plan × room type × night: minimum length of stay, closed to arrival, closed to departure.
- Contracts (agency ↔ property):
  - Net price = BAR minus a discount %.
  - Optional allotment: rooms per room type per night reserved for that agency, with a release period. Unsold allotment returns to free sale N days before arrival.
  - Agencies sell from their allotment first, then from free sale if the contract allows it.
- Each agency sets a markup %, which gives its sell price.

**Booking lifecycle** (a state machine; illegal transitions → 409 `INVALID_TRANSITION`)
- `held` → `confirmed` → `cancelled`; `held` → `expired` or `cancelled`.
- **Hold** (TTL from config, default 10 minutes) takes every night of the stay atomically:
  1. Lock the affected (room type, night) rows in date order, plus the agency's allotment rows.
  2. Check every night.
  3. Increment `held`.

  All nights or none.
- **Confirm** checks, under lock, that the hold hasn't expired, then charges a fake payment provider with test tokens:
  - `tok_ok`: the charge succeeds.
  - `tok_declined`: 402 `PAYMENT_DECLINED`.
  - `tok_timeout`: the provider records the charge but the call times out, and the API returns 504 `PAYMENT_TIMEOUT`. A retry with the same `Idempotency-Key` must confirm without a second charge. The provider call itself is idempotent, keyed by booking id.
- **Cancel:** computes the penalty from the rate plan's policy using the property's local date, and releases the nights.
- **Sweeper:** every 30 seconds it releases expired holds in batches with `FOR UPDATE SKIP LOCKED`, so running several API instances is safe.
- Every state change writes a `booking_events` row (an append-only audit trail) and an outbox row in the same transaction.

**Availability search:** `GET /availability?propertyId&checkIn&checkOut&rooms` returns, per room type × rate plan:
- whether it's bookable, and if not, why: `MIN_LOS`, `CTA`, `CTD`, `STOP_SELL` or `NO_AVAILABILITY`
- rooms left (the minimum over the nights)
- nightly prices and the total
- net and sell for agency users, per field policy

**ARI updates** (`revenue_manager`): availability, price and restrictions, either for one night or in bulk over a date range filtered by weekday. Each change emits an outbox event.

**Channel sync**
- An outbox relay delivers events (ARI changed, booking confirmed, booking cancelled) to a mock channel: `POST /mock-channel/inbox`, at a URL from config, HMAC-signed.
- Delivery is at least once; the receiver dedupes by event id.
- In demo mode the mock receiver fails about 20% of requests, so retries are visible.
- The delivery log is shown in the UI.

**Race demo** (`DEMO_MODE` only): `POST /demo/race { attempts ≤ 100, rooms }`.
- Creates a sandbox room type with K rooms on a future night and fires concurrent holds on separate connections.
- Returns each attempt's outcome and latency, then cleans up.

**Invariants**
- BKG-01 For every room type and night: sold + held ≤ total. Allotment usage never exceeds the allotment, and free-sale usage never exceeds free capacity.
- BKG-02 N concurrent holds for the last K rooms → exactly K succeed. Multi-night holds are all or nothing.
- BKG-03 An agency never consumes another agency's allotment.
- BKG-04 Expired holds always release their inventory, and an expired hold can't be confirmed.
- BKG-05 Retrying confirm with the same `Idempotency-Key`, including after `tok_timeout`, results in one charge and one confirmation.
- BKG-06 Status changes only through legal transitions, and every change has an audit event.
- BKG-07 Every committed change produces exactly one outbox event. Delivery is at least once, with no duplicate side effects at the receiver.
- BKG-08 Restrictions are enforced: minimum stay, CTA, CTD, stop-sell.
- BKG-09 The cancellation penalty follows the rate plan at the property's local date.
- BKG-10 Isolation: a hotel group sees the bookings at its own properties; an agency sees only its own bookings.
- BKG-11 Field visibility: the hotel never sees sell or margin; `agency_agent` never sees net or margin; `front_desk` sees no money fields.

**Screens (booking-web)**
1. **Log in as… and "Try this"**, as in the inventory app.
2. **Search & book:**
   - Choose a property, dates and rooms; results show the reason for each unavailable option.
   - Hold → a countdown → confirm with a test token.
   - Show the `tok_timeout` case: the UI retries with the same key and says "charged once".
3. **Bookings:** list and detail with the audit timeline; cancel with a penalty preview.
4. **ARI calendar:** a grid of room types × nights with availability, price and restrictions; inline edit and bulk update.
5. **Contracts and allotments** (hotel side); **my allotments and usage** (agency side).
6. **Channel sync log:** events, attempts, status.
7. **Race demo.**

## 7. Web apps (React + Vite → Cloudflare Pages)

- **API client:** typed from `@repo/contracts`.
  - Sends the bearer token.
  - Creates one `Idempotency-Key` per user action and reuses it on retries.
  - Turns problem+json responses into typed errors and toasts.
- **Mocks:** MSW handlers built from the contract shapes, used when `VITE_USE_MOCKS=true` during parallel development. The real API is the default.
- **Field visibility:** columns follow the fields present in the API response, not role checks in the UI.
- **UX:**
  - Back-office style: data-dense, clear, keyboard-friendly, with visible focus.
  - Loading, empty and error states everywhere. Dark mode.
  - Responsive down to tablet; mobile can be read-only.
  - A small banner: "Demo data resets nightly at 03:00 UTC".
- **Cloudflare Pages:**
  - A plain static `vite build` to `dist`.
  - No top-level `404.html`, so Pages serves the SPA for unknown routes.
  - `public/_headers` with security headers.
  - The API URL comes from `VITE_API_URL` in a committed `.env.production` (it isn't secret).
- **Performance:** route-level code splitting; initial JS around 250 KB gzip or less.

## 8. Testing and proof

- **Unit tests** for the pure rules: prices, restrictions, penalties, FEFO, average cost, policy evaluation.
- **Integration tests** on a real Postgres (Testcontainers): one per invariant ID, named after it, e.g. `BKG-02 concurrent holds never overbook`.
- **Concurrency tests** use separate connections, so the transactions really run in parallel. No `Promise.all` on a single connection.
- **HTTP e2e tests** (Supertest) for auth, permissions, idempotency and problem+json.
- **Playwright:** one smoke test per web app (log in as a user, run the main flow).
- **k6:** one contention scenario per app in `infra/k6/`. The README gives the results and the command to reproduce them.
- `pnpm test` runs everything except Playwright and k6.
- Each app's README has an invariants table: ID → rule → how it's enforced → test file.

## 9. Infra, CI, deploy

- **Local:** `infra/docker-compose.yml` runs Postgres and both APIs. Its init script creates both databases and the three roles. The web apps run with `pnpm dev`. Root scripts: `dev`, `build`, `test`, `lint`, `typecheck`, `db:migrate`, `db:seed`, `demo:reset`.
- **Images:** multi-stage, non-root user, with a healthcheck.
- **Production** (`infra/docker-compose.prod.yml`, my VPS):
  - Traefik routers for `inventory-api.mehdify.com` and `booking-api.mehdify.com` on my existing Traefik. Read the network and certresolver names from the VPS if SSH works; otherwise use `.env` placeholders.
  - A Traefik rate-limit middleware.
  - `restart: unless-stopped` on every service.
  - Postgres with a named volume.
  - Migrations run on deploy.
  - A nightly demo reset at 03:00 UTC.
- **CORS:** an allowlist from `CORS_ORIGINS`: the local ports, the `*.pages.dev` URLs, `inventory.mehdify.com` and `booking.mehdify.com`.
- **CI** (GitHub Actions): pnpm cache and Turborepo; lint → typecheck → test (Docker is available for Testcontainers) → build; a badge in the README. A separate Cloudflare Pages deploy workflow runs only when the `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` secrets exist.

## 10. Docs

- **Root README:**
  - What this is, in two sentences.
  - Both apps with demo links and "log in as" instructions.
  - An architecture diagram (Mermaid).
  - The shared packages and an invariants summary.
  - Running locally with one command.
  - The stack, the ADR index, and what's out of scope.
  - Author: Mehdi Rezaei, with links to linkedin.com/in/imehd-i79 and github.com/imehdi79.
- **App READMEs:**
  - The problem.
  - A domain diagram.
  - The invariants table.
  - Sequence diagrams for the key flows: hold → confirm with retry, FEFO issue, maker-checker.
  - The API docs link and the k6 results.
  - Trade-offs and what I'd do next.
- **ADRs** in `docs/adr/`, each 25 lines or fewer (context, decision, consequences). At least:
  - modular monolith + shared packages
  - the RLS setup and the three database roles
  - ledger + projection
  - concurrency control and lock ordering
  - holds with TTL + sweeper
  - idempotency semantics
  - transactional outbox
  - field policies in the app layer
  - moving average vs FIFO
  - Drizzle vs Prisma
  - bearer tokens in the demo vs httpOnly cookies
- **Screenshots** of the key screens, taken with Playwright, in `docs/media/`.

## 11. Execution plan

**Rules for every subagent**
- Read `BRIEF.md` and `docs/CONTRACT.md` first. The contract wins. If it's wrong or missing something, don't change it; put it in your report.
- Edit only the paths you own. `packages/contracts` and `packages/ui` are frozen during Phase 2b.
- Never run `pnpm add/install/remove`, git commands that write (commit, checkout, reset, stash), or `docker compose down -v`. If you need a dependency, report it and work around it for now.
- Tests use your own Testcontainers database. Stop every server you start.
- If a test depends on a platform piece that isn't finished yet, write it anyway and flag it in your report.
- End with a report of 40 lines or fewer: what's done, test results (passed and failed counts), deviations from the contract, open issues, dependencies you need.

**Phase 1: Design (lead, Opus) + scaffold (subagent, Sonnet) in parallel**
- If the folder isn't a git repo, run `git init` (branch `main`).
- Write `.claude/agents/scaffold.md` first and launch it. Then write the rest while it works.
- **Lead:**
  - `docs/CONTRACT.md`, covering:
    - per app: tables (columns, types, constraints, indexes, RLS rule), state machines, invariants with IDs and how each is enforced
    - the permission matrix and the field-visibility matrix
    - the endpoint table: method, path, permission, scope source, idempotent or not, request/response schema names, error codes
    - outbox event types and the error-code list
    - seed data, demo users and the "Try this" steps per app
    - ports, env vars and URLs
    - the TypeScript signatures of the public API of `@repo/tenancy` and `@repo/server-kit`
    - the file-ownership map for Phase 2
  - The ADRs and `docs/ASSUMPTIONS.md`.
  - The subagent files in `.claude/agents/`: the six from the Phase 2b table plus `contracts`, `reviewer` and `scaffold`. Each has `model: sonnet`, `disallowedTools: Agent`, and a body with its owned paths, done criteria and the rules above. `reviewer` gets read-only tools plus Bash.
- **`scaffold` subagent:**
  - The pnpm + Turborepo workspace with every app and package as a skeleton: package.json, tsconfig, eslint, prettier, Vitest config (with `unplugin-swc` in the Nest apps).
  - Every dependency from section 2 installed, plus `wrangler` as a root dev dependency.
  - `infra/docker-compose.yml` with Postgres and the init script.
  - The `@repo/ui` baseline: theme, app shell, Log-in-as switcher, Try-this panel, and an API client with problem+json handling and `Idempotency-Key`.
  - The root scripts, `.gitignore` and the `.env.example` files.
  - Done when `pnpm install && pnpm typecheck && pnpm build` pass on the skeleton.
- Then the lead commits and **STOPS**. Send me 15 lines or fewer on the domain model and the key decisions, and wait for "approved". I may edit `CONTRACT.md` first.

**Phase 2a: Contracts (subagent `contracts`, Sonnet)**
- `@repo/contracts`: every Zod schema, type, error code and permission name from `CONTRACT.md`.
- The public API files of `@repo/tenancy` and `@repo/server-kit`: the signatures, the tenancy, outbox and idempotency table schemas, and a working minimal `runInTenantTx` and request context. Everything else is a typed stub.
- Done when `pnpm typecheck` passes. The lead commits.

**Phase 2b: Build. Launch all six subagents in ONE message so they run in parallel. The lead doesn't edit their paths while they run.**

| Agent | Owns | Done when |
|---|---|---|
| `platform` | `packages/tenancy`, `packages/server-kit` (the public API stays compatible) | TEN-01..04 pass; auth, guards, field serializer, idempotency and the outbox relay base work |
| `inventory-api` | `apps/inventory-api` | every INV test passes; seed and race demo work |
| `booking-api` | `apps/booking-api` | every BKG test passes; sweeper, relay, mock channel, seed and race demo work |
| `inventory-web` | `apps/inventory-web` | every screen works against MSW mocks; the Playwright smoke test passes |
| `booking-web` | `apps/booking-web` | every screen works against MSW mocks; the Playwright smoke test passes |
| `infra` | `infra/`, `.github/`, root README skeleton | images build, `docker compose up` works, workflows pass `actionlint` |

**Phase 3: Integration (lead)**
1. Install the dependencies the agents asked for, and decide the contract issues they raised.
2. Point the web apps at the real APIs and run the whole stack (compose + `pnpm dev`).
3. Run every test, the Playwright smoke tests and the k6 scenarios. Send big fixes back to the owning subagent.
4. Make sure every invariant ID has a passing test.
5. Run the `reviewer` subagent against `BRIEF.md` and `CONTRACT.md`, focused on concurrency, RLS and idempotency. Fix what it finds.
6. Take the screenshots, finish the READMEs with real numbers, and commit in logical Conventional Commits.

**Phase 4: Ship and report**
- **GitHub:** before creating the public repo `imehdi79/erp-crs-engines` and pushing, scan for secrets and ask me.
- **APIs:** deploy to my VPS if SSH works from this machine. Otherwise leave `infra/deploy.sh` and the exact steps.
- **Web apps:** create the Pages projects if needed, then `pnpm wrangler pages deploy apps/<app>/dist --project-name <inventory-engine|booking-engine>`. Ask me to run `pnpm wrangler login`. I'll attach the custom domains (`inventory.mehdify.com`, `booking.mehdify.com`) myself.
- **Final report:**
  - the live URLs
  - every invariant ID with its test status
  - the k6 numbers
  - known gaps and assumptions
  - the DNS records I need to add
  - two honest CV lines per app, using only numbers from this repo

## 12. Out of scope

Real payment gateways, GDS and channel-manager integrations, email, currency conversion, accounting postings, purchase orders and suppliers, bin locations, partial transfer receipts, booking changes (new dates), overbooking policies, i18n, native mobile apps.
