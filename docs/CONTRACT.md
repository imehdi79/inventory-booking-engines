# CONTRACT

The single source of truth for Phase 2. `BRIEF.md` says _what_; this file says _exactly how_ the pieces fit. Subagents: if this file is wrong or silent, don't change it, report it. Assumptions behind these choices are in `docs/ASSUMPTIONS.md`; the reasoning is in `docs/adr/`.

Contents: 1 Conventions · 2 Shared tables · 3 Request pipeline · 4 Inventory · 5 Booking · 6 Errors · 7 Outbox events · 8 Env, ports, URLs · 9 Package APIs · 10 Seed and demo · 11 File ownership

---

## 1. Conventions

**IDs and time**

- Primary keys `uuid` default `gen_random_uuid()`. Append-only tables also have `seq bigint generated always as identity` for ordering and cursors.
- Timestamps `timestamptz`, JSON as ISO 8601 strings with `Z`. Hotel nights, check-in/out and lot expiry are `date`, JSON `YYYY-MM-DD`.
- "Today" for a hotel: `(now() AT TIME ZONE property.time_zone)::date`. In TS: `localDate(tz, now)` in `@repo/contracts` (pure, `Intl.DateTimeFormat`).

**Money and quantities**

- Money is integer minor units + ISO currency: JSON `{ "amountMinor": 12345, "currency": "EUR" }` (schema `Money`). DB `bigint` columns ending `_minor` plus a `currency char(3)` on the owning row.
- Percentages are integer basis points (`1500` = 15 %), columns ending `_bps`. No floats anywhere in money paths.
- Average cost: `NUMERIC(18,6)` in minor units per item unit (e.g. `125.500000` = €1.255). JSON as a decimal **string** (`"125.500000"`), schema `DecimalString`. Rounded to integer minor units (half away from zero) only when a value is presented or posted.
- Rounding helper: `roundHalfAwayFromZero` in `@repo/contracts`. Percent application: `applyBps(amountMinor, bps)` = `round(amountMinor * (10000 + bps) / 10000)` using integer/BigInt math.
- Stock quantities are positive `integer` in the item's unit. Ledger `qty` is signed.

**HTTP**

- REST + JSON, camelCase. Base path is the root (no `/api` prefix, no version prefix).
- Lists that can grow (ledger, bookings, channel events) use cursor pagination: query `cursor` (opaque base64url string), `limit` (default 50, max 200); response `{ items: T[], nextCursor: string | null }` (schema factory `page(T)`).
- Short lists (warehouses, items, stock rows, properties, contracts) return plain arrays.
- Errors: RFC 9457 problem+json, see §6.
- Every state-changing `POST` requires `Idempotency-Key` (8–128 chars, `[A-Za-z0-9_-]`), except `/auth/*`, `/mock-channel/inbox` and `/demo/race` (a demo harness that manages its own transactions, §4.7, §5.8). No `PUT`/`PATCH`/`DELETE` endpoints exist; every write is a `POST` (commands, not CRUD).
- Zod 4 schemas in `@repo/contracts` carry `.meta({ id: 'SchemaName' })`; OpenAPI is generated from the endpoint registry (§9.1) with `@asteasolutions/zod-to-openapi`; Swagger UI at `/docs`, JSON at `/docs/openapi.json`.

**Database access**

- Drizzle core query builder + `sql` template only. No relational query API (`db.query.*`), so the transaction type stays schema-agnostic.
- Tables, columns, CHECKs, FKs and indexes: Drizzle schema → `drizzle-kit generate`.
- RLS policies, grants, triggers and SECURITY DEFINER functions: hand-written **repeatable** SQL files (idempotent: `CREATE OR REPLACE`, `DROP POLICY IF EXISTS` + `CREATE POLICY`), applied by `db:migrate` after Drizzle migrations, in file-name order: first `packages/tenancy/sql/*.sql`, then `packages/server-kit/sql/*.sql`, then `apps/<app>/src/db/sql/*.sql`. See ADR-002.
- Every tenant table: `ENABLE` + `FORCE ROW LEVEL SECURITY`. Standard policy name `tenant_isolation`, expression uses the helper `app_current_org()`:
  ```sql
  CREATE OR REPLACE FUNCTION app_current_org() RETURNS uuid LANGUAGE sql STABLE
    AS $$ SELECT nullif(current_setting('app.org_id', true), '')::uuid $$;
  CREATE OR REPLACE FUNCTION app_current_user() RETURNS uuid LANGUAGE sql STABLE
    AS $$ SELECT nullif(current_setting('app.user_id', true), '')::uuid $$;
  ```
  `org_id = app_current_org()` is NULL-safe: with no tenant set it's NULL, so zero rows (fail closed).
- Grants: `app_owner` owns everything. `app_rw` gets `SELECT, INSERT, UPDATE, DELETE` on tenant tables unless listed otherwise; `INSERT, SELECT` only on `stock_movements`, `booking_events`, `outbox_events`; `SELECT` only on `outbox_deliveries` (the relay writes them). `app_jobs` gets exactly the grants listed per job. Sequences: `USAGE` where inserts need them.
- Never `select().from(users)` as `app_rw`: it can't read `password_hash`, so a star select fails. Always list columns (`publicUserColumns` from `@repo/tenancy/schema`, §9.3). The same rule holds for any table with column grants.

---

## 2. Shared tables

### 2.1 `@repo/tenancy` (in both databases)

| Table              | Columns                                                                                                                                                                | Constraints / indexes                                                                                                | RLS (`app_rw`)                                                                                                                                     |
| ------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| `organizations`    | `id uuid pk`, `name text not null`, `kind text not null`, `created_at timestamptz not null default now()`                                                              | CHECK `kind in ('company','hotel_group','agency')`                                                                   | SELECT: `id = app_current_org()` **or** (booking DB only, added by the booking app's SQL) a contract links the two orgs. No writes.                |
| `users`            | `id uuid pk`, `org_id uuid not null fk`, `email text not null`, `name text not null`, `password_hash text not null`, `demo_can text`, `demo_cannot text`, `created_at` | unique index on `lower(email)`; index `org_id`                                                                       | SELECT: `org_id = app_current_org()`. No writes. Column privilege: `app_rw` can't SELECT `password_hash` (grant SELECT on the other columns only). |
| `role_assignments` | `id uuid pk`, `org_id uuid not null fk`, `user_id uuid not null fk users`, `role text not null`, `scope_type text`, `scope_id uuid`, `created_at`                      | CHECK `(scope_type is null) = (scope_id is null)`; UNIQUE NULLS NOT DISTINCT `(user_id, role, scope_type, scope_id)` | SELECT: `org_id = app_current_org()`. No writes.                                                                                                   |

Role names are plain text validated by the app's role enum (so one table serves both apps).

**Auth lookups bypass RLS through SECURITY DEFINER functions** (owned by `app_owner`, `SET search_path = public, pg_temp`, `EXECUTE` revoked from `PUBLIC` and granted to `app_rw` only). Every SECURITY DEFINER function in the repo uses that `search_path`:

- `auth_find_user_by_email(p_email text)` → `(id, org_id, org_kind, org_name, email, name, password_hash)`
- `auth_find_user_by_id(p_id uuid)` → same columns
- `auth_user_roles(p_user_id uuid)` → `(role, scope_type, scope_id)`
- `auth_list_demo_users()` → `(id, org_id, org_kind, org_name, email, name, demo_can, demo_cannot)` where `demo_can is not null`, ordered by org name, then email.

### 2.2 `@repo/server-kit` (in both databases)

| Table               | Columns                                                                                                                                                                                                                                                                                                                                                                                                  | Constraints / indexes                                                             | RLS / grants                                                                             |
| ------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| `idempotency_keys`  | `org_id uuid`, `key text`, `user_id uuid not null`, `request_hash text not null`, `status text not null` (`in_progress`/`completed`), `lock_token uuid not null`, `locked_until timestamptz not null`, `response_status int`, `response_body jsonb`, `created_at`, `expires_at timestamptz not null` (created + 24 h)                                                                                    | PK `(org_id, key)`; index `expires_at`                                            | tenant_isolation; `app_rw` SELECT/INSERT/UPDATE/DELETE; `app_jobs` SELECT, DELETE (expiry purge; the `WHERE expires_at < now()` needs SELECT) |
| `outbox_events`     | `id uuid pk`, `seq bigint identity`, `org_id uuid not null`, `type text not null`, `aggregate_type text not null`, `aggregate_id uuid not null`, `payload jsonb not null`, `status text not null default 'pending'` (`pending`/`delivered`/`dead`), `attempts int not null default 0`, `next_attempt_at timestamptz not null default now()`, `last_error text`, `created_at`, `delivered_at timestamptz` | partial index `(next_attempt_at) where status = 'pending'`; index `(org_id, seq)` | `tenant_isolation` FOR ALL with `USING` **and** `WITH CHECK` `org_id = app_current_org()` (covers INSERT, not only SELECT); `app_rw` INSERT, SELECT; `app_jobs` SELECT, UPDATE          |
| `outbox_deliveries` | `id uuid pk`, `seq bigint identity`, `org_id uuid not null` (copied from the event), `event_id uuid not null fk`, `attempt int not null`, `attempted_at timestamptz not null`, `http_status int`, `error text`, `duration_ms int not null`                                                                                                                                                                                       | index `(event_id, attempt)`                                                       | `tenant_isolation` (`org_id = app_current_org()`); `app_rw` SELECT only; `app_jobs` INSERT, SELECT                      |

The inventory app doesn't emit outbox events (no consumer; see ASSUMPTIONS A-14), but the tables exist in both DBs because server-kit owns them.

**Outbox ownership (booking).** Booking and ARI events belong to the hotel group: `outbox_events.org_id` = the property's hotel org, because the channel manager is the hotel's integration and only hotel roles have `channel.read`. Agency sessions create `booking.held/confirmed/cancelled` events, so:

- The booking app adds a second, permissive INSERT policy `outbox_insert_contracted_agency` on `outbox_events`: `WITH CHECK (org_id = app_current_org() OR EXISTS (SELECT 1 FROM contracts c WHERE c.org_id = outbox_events.org_id AND c.agency_org_id = app_current_org()))`.
- `enqueueOutbox` generates the id in the app (`randomUUID()`) and inserts **without `RETURNING`**: `RETURNING` requires the new row to pass the SELECT policy, which an agency session doesn't.
- `outbox_deliveries` rows copy the event's `org_id`, so the hotel sees the delivery log and agencies never do.

---

## 3. Request pipeline

Order for every request. Nest runs middleware, then guards, then interceptors (the first registered is the outermost), then pipes, then the handler:

`RequestIdMiddleware` → `AuthGuard` → `PermissionGuard` → `FieldWriteGuard` (a plain guard after `PermissionGuard`: a pure check on the raw body, no tx) → `TenantRequestInterceptor` (outer: tx + idempotency) → `FieldVisibilityInterceptor` (inner: serializes the handler's result inside the tx) → `ZodValidationPipe` → handler; `ProblemFilter` on errors.

Because `FieldVisibilityInterceptor` sits inside `TenantRequestInterceptor`, the response the idempotency step stores is the serialized body.

1. **Request id**: `x-request-id` header if valid UUID, else new UUID; echoed in the response header.
2. **AuthGuard** (global): verifies `Authorization: Bearer <jwt>` (HS256, `jose`, `iss = JWT_ISSUER`, `exp` 1 h). Skipped for routes marked `@Public()` and the path prefixes `/health`, `/ready`, `/docs`, `/auth/` and `/mock-channel/`. Missing/invalid → 401 `UNAUTHENTICATED`. Builds `RequestContext` from claims:
   ```json
   {
     "sub": "<userId>",
     "org": "<orgId>",
     "kind": "company",
     "name": "Carl Clerk",
     "roles": [{ "role": "clerk", "scope": { "type": "warehouse", "id": "<uuid>" } }],
     "iss": "inventory-api",
     "iat": 0,
     "exp": 0
   }
   ```
   Roles live in the token (no DB hit per request); revocation lag ≤ 1 h (A-07).
3. **PermissionGuard**: reads `@Can(permission, scopeOpts?)`. Every non-public route must declare `@Can` (or `@Authenticated()` for `/me`); a route with neither fails at startup. Scope id comes from `body.x`, `params.x`, `query.x` or `resolver:<name>` (an app-registered async resolver run in a short tenant tx, e.g. `resolver:transferDestination`). Rule: allowed iff some grant has the permission (via the app's role registry) **and** (grant is unscoped **or** grant scope type+id equals the endpoint scope). Endpoint with no scope option: any grant with the permission. Scope id missing (absent field, or the resolver returns null for an unknown id): only unscoped grants pass; a scoped-only caller gets 403. Deny → 403 `FORBIDDEN`, logged at `warn` with permission and scope.
4. **TenantRequestInterceptor** (one transaction per request):
   - Non-idempotent requests: `withRetry(() => runInTenantTx(ctx, tx => handler))` with the tx in AsyncLocalStorage (`currentTx()`).
   - Routes marked `@NoRequestTx()` (§9.3; only `/demo/race`) get no request tx and no idempotency: the handler opens its own transactions. The request context (ALS) is still bound.
   - `POST` with idempotency (default for POST; `@SkipIdempotency()` opts out):
     1. Missing/invalid header → 400 `IDEMPOTENCY_KEY_REQUIRED`.
     2. `requestHash = sha256(method + ' ' + path + '\n' + userId + '\n' + canonicalJson(body))`, where `path` is the concrete request path with its ids (`/bookings/<id>/confirm`, not the route pattern), so one key can never replay across resources.
     3. **Claim** in its own short tenant tx: `INSERT … ON CONFLICT DO NOTHING` with a fresh `lock_token` and `locked_until = now() + 60 s`. On conflict, read the row:
        - hash differs (includes different user) → 422 `IDEMPOTENCY_KEY_REUSED`
        - `completed` → replay stored status + body (header `Idempotent-Replayed: true`)
        - `in_progress` and `locked_until > now()` → 409 `REQUEST_IN_PROGRESS`
        - `in_progress` and stale → take over with `UPDATE … SET lock_token = new WHERE lock_token = old` (0 rows → 409 `REQUEST_IN_PROGRESS`)
     4. **Execute** in the business tx; at its end, in the **same tx**: `UPDATE idempotency_keys SET status='completed', response_status, response_body WHERE org_id, key AND lock_token = mine`. 0 rows → throw (tx rolls back) → 409 `REQUEST_IN_PROGRESS`. So the business effect and the stored response commit atomically, and at most one execution ever commits (INV-08, BKG-05).
     5. Handler throws a 4xx `AppError` → business tx rolls back; store the problem response (`completed`) in a new short tx. 5xx, unknown error or 400 `VALIDATION_FAILED` (the pipe runs inside the interceptor) → delete the key row (`WHERE lock_token = mine`) so a retry, or a corrected body, re-executes.
   - The stored body is the **serialized** body (after field policies). Replays are only for the same user (hash includes user).
   - Retries: `40001`/`40P01` → up to 3 attempts total, jittered 10–50 ms; then 503 `CONCURRENCY_CONFLICT`.
   - Isolation level: READ COMMITTED + explicit row locks (ADR-004).
5. **FieldWriteGuard** (guard, runs before the interceptors): per-endpoint `@WritePolicy('ReceiptRequest')`; if the body contains a restricted key the caller's roles can't write → 403 `FIELD_NOT_WRITABLE` (`errors: [{ path, message }]`). Absent keys are fine. Pure check; it opens no tx. (A denied request never claims its idempotency key, so the client can fix the body and reuse the key.)
6. **FieldVisibilityInterceptor** (registered after, so inside, `TenantRequestInterceptor`): `@Serialize('Resource')` names the response resource; arrays and `page()` envelopes are walked; nested resources follow the registry. Restricted keys the caller can't see are **deleted** (`delete obj[k]`), not nulled. Union over all the caller's roles (scope ignored for visibility). Every authenticated route must declare `@Serialize(resource)` or `@Serialize(null)` (nothing restricted); `TenancyModule` refuses to start if one is missing, so a forgotten decorator can't leak.

**`runInTenantTx`** opens a transaction on the `app_rw` pool and runs, first thing:

```sql
SELECT set_config('app.org_id', $1, true), set_config('app.user_id', $2, true);
```

Background jobs use the `app_jobs` pool (BYPASSRLS) via `runJobTx(fn)` and never the `app_rw` pool; request handlers never touch the jobs pool. The DI tokens are separate (`RW_DB`, `JOBS_DB`), and only `@repo/tenancy` and `@repo/server-kit` job classes inject `JOBS_DB`.

---

## 4. Inventory Engine (`apps/inventory-api`, DB `inventory`)

### 4.1 Tables

All have `org_id uuid not null` + `tenant_isolation` policy (`org_id = app_current_org()`) for all commands, FORCE RLS.

| Table                | Columns                                                                                                                                                                                                                                                              | Constraints / indexes                                                                                                                                                                                                     | Notes                                                                                                                                                                                                                                                                                                                                                                                                              |
| -------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `company_settings`   | `org_id pk fk organizations`, `currency char(3) not null default 'EUR'`, `adjustment_threshold_minor bigint not null default 50000`                                                                                                                                  | CHECK threshold ≥ 0                                                                                                                                                                                                       | app_rw SELECT only                                                                                                                                                                                                                                                                                                                                                                                                 |
| `warehouses`         | `id`, `org_id`, `code text`, `name text`, `created_at`                                                                                                                                                                                                               | UNIQUE `(org_id, code)`                                                                                                                                                                                                   |                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `items`              | `id`, `org_id`, `sku text`, `name text`, `unit text`, `lot_tracked boolean not null`, `avg_cost numeric(18,6) not null default 0`, `qty_on_books integer not null default 0`, `sandbox boolean not null default false`, `created_at`                                 | UNIQUE `(org_id, sku)`; CHECK `avg_cost >= 0`, `qty_on_books >= 0`                                                                                                                                                        | `qty_on_books` = on hand in all warehouses + in transit; maintained with every movement under the item lock. `sandbox` rows are hidden from every list (race demo).                                                                                                                                                                                                                                                |
| `reorder_points`     | `org_id`, `item_id fk`, `warehouse_id fk`, `qty integer not null`                                                                                                                                                                                                    | PK `(item_id, warehouse_id)`; CHECK `qty >= 0`                                                                                                                                                                            |                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `lots`               | `id`, `org_id`, `item_id fk`, `code text`, `expiry_date date not null`, `created_at`                                                                                                                                                                                 | UNIQUE `(item_id, code)`                                                                                                                                                                                                  | A lot is item-level and travels between warehouses.                                                                                                                                                                                                                                                                                                                                                                |
| `stock_balances`     | `org_id`, `item_id`, `warehouse_id`, `on_hand integer not null default 0`, `reserved integer not null default 0`, `updated_at`                                                                                                                                       | PK `(item_id, warehouse_id)`; CHECK `on_hand >= 0`, `reserved >= 0`, `reserved <= on_hand`                                                                                                                                | Totals projection.                                                                                                                                                                                                                                                                                                                                                                                                 |
| `stock_lot_balances` | `org_id`, `item_id`, `warehouse_id`, `lot_id fk`, `on_hand integer not null default 0`                                                                                                                                                                               | PK `(item_id, warehouse_id, lot_id)`; CHECK `on_hand >= 0`; index `(item_id, warehouse_id)`                                                                                                                               | Lot projection. Reservations are not per lot (A-03).                                                                                                                                                                                                                                                                                                                                                               |
| `stock_movements`    | `id`, `seq bigint identity`, `org_id`, `item_id`, `warehouse_id`, `lot_id null`, `type text`, `qty integer not null`, `unit_cost numeric(18,6) not null`, `reference_type text not null`, `reference_id uuid`, `note text`, `created_by uuid not null`, `created_at` | CHECK `type in ('receipt','issue','transfer_out','transfer_in','adjustment')`; CHECK `qty <> 0`; CHECK sign: receipt/transfer_in > 0, issue/transfer_out < 0; index `(item_id, warehouse_id, seq)`; index `(org_id, seq)` | **Append-only**: app_rw INSERT, SELECT; trigger `stock_movements_immutable` BEFORE UPDATE OR DELETE → `RAISE EXCEPTION 'stock_movements is append-only' USING ERRCODE = 'P0001'` (fires for every role; TRUNCATE in demo reset is unaffected). `unit_cost` = receipt cost, or the item's avg cost at the time for every other type. `reference_type in ('receipt','issue','reservation','transfer','adjustment')`. |
| `reservations`       | `id`, `org_id`, `item_id`, `warehouse_id`, `qty integer`, `sales_order_ref text not null`, `status text not null default 'active'`, `created_by`, `created_at`, `closed_at`                                                                                          | CHECK `qty > 0`; CHECK status in (`active`,`fulfilled`,`released`); index `(item_id, warehouse_id) where status='active'`                                                                                                 |                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `transfers`          | `id`, `org_id`, `item_id`, `from_warehouse_id`, `to_warehouse_id`, `qty integer`, `status text not null default 'shipped'`, `created_by`, `shipped_at`, `received_at`, `cancelled_at`, `closed_by`                                                                   | CHECK `from <> to`, `qty > 0`, status in (`shipped`,`received`,`cancelled`)                                                                                                                                               |                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `transfer_lots`      | `org_id`, `transfer_id fk`, `lot_id null`, `qty integer`                                                                                                                                                                                                             | UNIQUE NULLS NOT DISTINCT `(transfer_id, lot_id)`; CHECK `qty > 0`                                                                                                                                                        | Lot picks at ship time (one row with null lot for non-lot items).                                                                                                                                                                                                                                                                                                                                                  |
| `adjustments`        | `id`, `org_id`, `item_id`, `warehouse_id`, `lot_id null`, `qty integer`, `reason text not null`, `value_minor bigint not null`, `status text not null`, `requested_by uuid not null`, `decided_by uuid`, `requested_at`, `decided_at`                                | CHECK `qty <> 0`; status in (`posted`,`pending_approval`,`approved`,`rejected`); **CHECK `decided_by is null or decided_by <> requested_by`** (INV-06 at DB level)                                                        | `value_minor` = round(\|qty × avg_cost\|) at request time.                                                                                                                                                                                                                                                                                                                                                         |

### 4.2 State machines (transition registries, not switches)

- Reservation: `active → fulfilled | released`.
- Transfer: `shipped → received | cancelled`.
- Adjustment: created as `posted` (|qty × avg_cost| ≤ threshold) or `pending_approval`; `pending_approval → approved | rejected`.
  Illegal transition → 409 `INVALID_TRANSITION`.

### 4.3 Domain rules (pure functions, unit tested)

- **Moving average on receipt**: `newAvg = (qtyOnBooks × avg + qty × unitCost) / (qtyOnBooks + qty)`, computed in Postgres `numeric` (or decimal string math), stored at scale 6. When `qtyOnBooks = 0`, `newAvg = unitCost`. Receipts without `unitCostMinor` (clerks) are valued at the current average; average unchanged.
- **FEFO**: candidates = lots of the item in the warehouse with `on_hand > 0` and `expiry_date >= today (UTC)`; order `expiry_date, lot.id`; take greedily; split across lots. Not enough → `INSUFFICIENT_STOCK`. Expired lots are never picked. Pure: `pickFefo(lots, qty, today) → Pick[] | InsufficientStock`.
- **Available** = `on_hand − reserved` (totals). Issue also needs enough non-expired lot stock (lot-tracked items).
- **Adjustment threshold**: posts immediately iff `|qty| × avg_cost ≤ adjustment_threshold_minor` (compare unrounded).
- **Valuation**: per warehouse `Σ on_hand × avg_cost` + in transit `Σ shipped transfer qty × avg_cost`, each rounded once at presentation.

### 4.4 Concurrency

Lock order (all transactions, always): **document row** (reservation / transfer / adjustment, `FOR UPDATE`) → **`items` row** (`FOR UPDATE`) → **`stock_balances`** rows ordered by `warehouse_id` → **`stock_lot_balances`** rows ordered by `lots.expiry_date, lot_id`. Balance changes are conditional updates (`UPDATE … SET on_hand = on_hand - $q WHERE … AND on_hand - reserved >= $q RETURNING …`; 0 rows → `INSUFFICIENT_STOCK`). The item lock serialises all movements of one item, which also keeps the moving average exact. Retry on `40001`/`40P01` (§3).

### 4.5 Roles and permissions

Permission names (`@repo/contracts` `InventoryPermission`): `item.read`, `stock.read`, `stock.receive`, `stock.issue`, `stock.reserve`, `transfer.ship`, `transfer.receive`, `transfer.cancel`, `stock.adjust.request`, `stock.adjust.approve`, `valuation.read`, `integrity.read`, `demo.race`.

| Permission                      | admin | warehouse_manager (scoped) | clerk (scoped)    | sales | auditor |
| ------------------------------- | ----- | -------------------------- | ----------------- | ----- | ------- |
| item.read, stock.read           | ✓     | ✓ (org-wide read)          | ✓ (org-wide read) | ✓     | ✓       |
| stock.receive, stock.issue      | ✓     | ✓ in scope                 | ✓ in scope        | –     | –       |
| stock.reserve                   | ✓     | ✓ in scope                 | –                 | ✓     | –       |
| transfer.ship, transfer.receive | ✓     | ✓ in scope                 | ✓ in scope        | –     | –       |
| transfer.cancel                 | ✓     | ✓ in scope                 | –                 | –     | –       |
| stock.adjust.request            | ✓     | ✓ in scope                 | ✓ in scope        | –     | –       |
| stock.adjust.approve            | ✓     | ✓ in scope (not own)       | –                 | –     | –       |
| valuation.read, integrity.read  | ✓     | –                          | –                 | –     | ✓       |
| demo.race                       | ✓     | ✓                          | ✓                 | ✓     | ✓       |

Scope type: `warehouse`. Reads are org-wide for scoped roles; writes are scope-checked (A-04).

### 4.6 Field visibility (restricted fields; everything else is visible to anyone with the read permission)

| Resource                   | Restricted fields   | Visible to                        |
| -------------------------- | ------------------- | --------------------------------- |
| `Item`                     | `avgCost`           | admin, warehouse_manager, auditor |
| `StockRow`                 | `avgCost`, `value`  | admin, warehouse_manager, auditor |
| `LotBalance`               | `value`             | admin, warehouse_manager, auditor |
| `Movement` / `LedgerEntry` | `unitCost`, `value` | admin, warehouse_manager, auditor |
| `Transfer`                 | `value`             | admin, warehouse_manager, auditor |
| `Adjustment`               | `value`             | admin, warehouse_manager, auditor |

Nested: `IssueResult.movements[] → Movement`, `ReceiptResult.movement → Movement`, `TransferDetail.transfer → Transfer`. Clerk and sales never receive a cost key (INV-10).

**Write policy**: `ReceiptRequest.unitCostMinor` writable by admin, warehouse_manager. A clerk sending it → 403 `FIELD_NOT_WRITABLE`.

### 4.7 Endpoints

Legend: Idem = requires `Idempotency-Key`. Scope = scope source for `@Can`. Schemas are `@repo/contracts` names.

| Method | Path                        | Permission           | Scope                         | Idem | Request → Response                                                                                                                    | Errors                                                             |
| ------ | --------------------------- | -------------------- | ----------------------------- | ---- | ------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------ |
| POST   | `/auth/login`               | public               |                               | no   | `LoginRequest` → `LoginResponse`                                                                                                      | INVALID_CREDENTIALS, VALIDATION_FAILED                             |
| GET    | `/auth/demo-users`          | public, DEMO_MODE    |                               |      | → `DemoUser[]`                                                                                                                        | NOT_FOUND (demo off)                                               |
| POST   | `/auth/demo-login`          | public, DEMO_MODE    |                               | no   | `DemoLoginRequest` → `LoginResponse`                                                                                                  | NOT_FOUND                                                          |
| GET    | `/me`                       | authenticated        |                               |      | → `Me`                                                                                                                                |                                                                    |
| GET    | `/health`, `/ready`         | public               |                               |      | → `Health`                                                                                                                            | 503 on `/ready`                                                    |
| GET    | `/warehouses`               | item.read            |                               |      | → `Warehouse[]`                                                                                                                       |                                                                    |
| GET    | `/items`                    | item.read            |                               |      | → `Item[]` (Serialize `Item`)                                                                                                         |                                                                    |
| GET    | `/items/:itemId`            | item.read            |                               |      | → `ItemDetail` (item, lots with balances per warehouse, active reservations)                                                          | NOT_FOUND                                                          |
| GET    | `/stock`                    | stock.read           |                               |      | query `StockQuery {warehouseId?, lowOnly?}` → `StockRow[]`                                                                            |                                                                    |
| GET    | `/items/:itemId/ledger`     | stock.read           |                               |      | query `LedgerQuery {warehouseId?, cursor?, limit?}` → `page(LedgerEntry)` newest first with `runningBalance`                          | NOT_FOUND                                                          |
| POST   | `/receipts`                 | stock.receive        | body.warehouseId              | yes  | `ReceiptRequest {itemId, warehouseId, qty, unitCostMinor?, lot?: {code, expiryDate}}` → 201 `ReceiptResult`                           | LOT_REQUIRED, LOT_NOT_ALLOWED, LOT_EXPIRED, FIELD_NOT_WRITABLE     |
| POST   | `/issues`                   | stock.issue          | body.warehouseId              | yes  | `IssueRequest {itemId, warehouseId, qty, reference?}` → 201 `IssueResult {picks: Pick[], movements}`                                  | INSUFFICIENT_STOCK                                                 |
| GET    | `/reservations`             | stock.read           |                               |      | query `{itemId?, status?}` → `Reservation[]`                                                                                          |                                                                    |
| POST   | `/reservations`             | stock.reserve        | body.warehouseId              | yes  | `ReservationRequest {itemId, warehouseId, qty, salesOrderRef}` → 201 `Reservation`                                                    | INSUFFICIENT_STOCK                                                 |
| POST   | `/reservations/:id/fulfil`  | stock.reserve        | resolver:reservationWarehouse | yes  | `{}` → 200 `IssueResult`                                                                                                              | INVALID_TRANSITION, INSUFFICIENT_STOCK (expired lots)              |
| POST   | `/reservations/:id/release` | stock.reserve        | resolver:reservationWarehouse | yes  | `{}` → 200 `Reservation`                                                                                                              | INVALID_TRANSITION                                                 |
| GET    | `/transfers`                | stock.read           |                               |      | query `{status?}` → `Transfer[]`                                                                                                      |                                                                    |
| POST   | `/transfers`                | transfer.ship        | body.fromWarehouseId          | yes  | `TransferRequest {itemId, fromWarehouseId, toWarehouseId, qty}` → 201 `TransferDetail {transfer, lots}`                               | INSUFFICIENT_STOCK, VALIDATION_FAILED (same warehouse)             |
| POST   | `/transfers/:id/receive`    | transfer.receive     | resolver:transferDestination  | yes  | `{}` → 200 `TransferDetail`                                                                                                           | INVALID_TRANSITION                                                 |
| POST   | `/transfers/:id/cancel`     | transfer.cancel      | resolver:transferSource       | yes  | `{}` → 200 `TransferDetail`                                                                                                           | INVALID_TRANSITION                                                 |
| GET    | `/adjustments`              | stock.read           |                               |      | query `{status?}` → `Adjustment[]`                                                                                                    |                                                                    |
| POST   | `/adjustments`              | stock.adjust.request | body.warehouseId              | yes  | `AdjustmentRequest {itemId, warehouseId, lotId?, qty, reason}` → 201 `Adjustment` (`posted` or `pending_approval`)                    | INSUFFICIENT_STOCK, LOT_REQUIRED, LOT_NOT_ALLOWED                  |
| POST   | `/adjustments/:id/approve`  | stock.adjust.approve | resolver:adjustmentWarehouse  | yes  | `{}` → 200 `Adjustment`                                                                                                               | APPROVER_SAME_AS_REQUESTER, INVALID_TRANSITION, INSUFFICIENT_STOCK |
| POST   | `/adjustments/:id/reject`   | stock.adjust.approve | resolver:adjustmentWarehouse  | yes  | `{}` → 200 `Adjustment`                                                                                                               | APPROVER_SAME_AS_REQUESTER, INVALID_TRANSITION                     |
| GET    | `/valuation`                | valuation.read       |                               |      | → `Valuation {currency, warehouses: [{warehouseId, code, value}], inTransit, total, asOf}`                                            |                                                                    |
| GET    | `/integrity`                | integrity.read       |                               |      | → `IntegrityReport {ok, checkedAt, mismatches: [...]}`                                                                                |                                                                    |
| POST   | `/demo/race`                | demo.race, DEMO_MODE |                               | no (`@SkipIdempotency`, `@NoRequestTx`) | `InventoryRaceRequest {attempts 1..100, units 1..50}` → 200 `RaceResult {attempts: [{n, ok, code?, latencyMs}], succeeded, expected}` | NOT_FOUND (demo off)                                               |

Integrity check (`GET /integrity`, also a test helper): recompute (one SQL statement, so one snapshot; it runs inside the request tx, whose isolation level is already fixed) from `stock_movements` the sums per (item, warehouse) and per (item, warehouse, lot), recompute `reserved` from active reservations, `qty_on_books` from ledger + in-transit transfers, and compare with the projections. `ok = mismatches.length === 0`.

Race demo: the route is `@NoRequestTx()` + `@SkipIdempotency()`, so it runs outside any request transaction and the handler owns its transactions. Each step runs in the caller's tenant context (org + user):

1. **Setup** commits in its own tx: create a `sandbox` item (non-lot) and receive `units` in the first warehouse.
2. **Attempts**: fire `attempts` issues of 1 unit each, concurrently, each in its own `runInTenantTx` (with `withRetry`) via the real `StockService.issue`. Attempts use a **dedicated `app_rw` pool** (`createPool(DATABASE_URL, { max: 20, applicationName: 'inventory-race' })`, created once by the demo module), so a race can't starve normal requests.
3. **Cleanup** runs last in its own tx: adjust remaining stock to zero (posted, sandbox) and leave the item `sandbox = true` (hidden).

Ledger rows stay (immutable; the nightly reset wipes them). `expected = min(attempts, units)`.

### 4.8 Invariants

| ID     | Rule                                                | Enforced by                                               | Test                                          |
| ------ | --------------------------------------------------- | --------------------------------------------------------- | --------------------------------------------- |
| INV-01 | `on_hand ≥ 0`, `reserved ≥ 0`, `reserved ≤ on_hand` | CHECK constraints + conditional updates                   | `test/inv-01-balances-never-negative.test.ts` |
| INV-02 | Projections = Σ ledger                              | same-tx projection updates; integrity check               | `test/inv-02-balances-match-ledger.test.ts`   |
| INV-03 | Movements immutable                                 | grants (INSERT/SELECT) + trigger                          | `test/inv-03-movements-immutable.test.ts`     |
| INV-04 | N concurrent issues for last K → exactly K succeed  | item lock + conditional update, separate connections      | `test/inv-04-concurrent-issues.test.ts`       |
| INV-05 | FEFO; expired never issued                          | `pickFefo` + lot locks in expiry order                    | `test/inv-05-fefo.test.ts` (+ unit)           |
| INV-06 | Requester can't approve own adjustment              | service check + DB CHECK                                  | `test/inv-06-maker-checker.test.ts`           |
| INV-07 | Transfers conserve quantity                         | transfer_out/in movements, in-transit = shipped transfers | `test/inv-07-transfer-conservation.test.ts`   |
| INV-08 | Same key → never two movements                      | idempotency claim + same-tx completion                    | `test/inv-08-idempotent-movements.test.ts`    |
| INV-09 | Clerk scoped to A can't move stock in B             | PermissionGuard scope                                     | `test/inv-09-scoped-clerk.test.ts`            |
| INV-10 | No cost keys for clerk/sales                        | field serializer                                          | `test/inv-10-cost-fields-hidden.test.ts`      |

---

## 5. Hotel Booking Engine (`apps/booking-api`, DB `booking`)

### 5.1 Tables and RLS

Helper SQL (booking app): `app_agency_has_property(p_property uuid)` = `EXISTS (SELECT 1 FROM contracts c WHERE c.property_id = p_property AND c.agency_org_id = app_current_org())` (SECURITY INVOKER; contracts' own policy applies and doesn't reference these tables, so no recursion).

| Table              | Columns                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | Constraints / indexes                                                                                                                                                                                                      | RLS                                                                                                                                                                                                                                                                                                       |
| ------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `properties`       | `id`, `org_id` (hotel group), `code`, `name`, `time_zone text not null` (IANA), `currency char(3) not null`, `sandbox bool default false`, `created_at`                                                                                                                                                                                                                                                                                                                                                                                                                                 | UNIQUE `(org_id, code)`                                                                                                                                                                                                    | SELECT: `org_id = cur OR app_agency_has_property(id)`. INSERT/UPDATE/DELETE: `org_id = cur`.                                                                                                                                                                                                              |
| `room_types`       | `id`, `org_id`, `property_id fk`, `code`, `name`, `max_occupancy int`, `sandbox bool default false`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | UNIQUE `(property_id, code)`                                                                                                                                                                                               | as properties (via `property_id`)                                                                                                                                                                                                                                                                         |
| `rate_plans`       | `id`, `org_id`, `property_id`, `code`, `name`, `cancellation_policy text not null`, `parent_rate_plan_id uuid null fk`, `derived_adjustment_bps int null`                                                                                                                                                                                                                                                                                                                                                                                                                               | UNIQUE `(property_id, code)`; CHECK `(parent_rate_plan_id is null) = (derived_adjustment_bps is null)`; CHECK `cancellation_policy in ('FLEX_2D_FIRST_NIGHT','NON_REFUNDABLE')`                                            | as properties                                                                                                                                                                                                                                                                                             |
| `room_nights`      | `org_id`, `property_id`, `room_type_id`, `night date`, `total int`, `allotted int default 0`, `free_sold int default 0`, `free_held int default 0`, `stop_sell bool default false`, `updated_at`                                                                                                                                                                                                                                                                                                                                                                                        | PK `(room_type_id, night)`; CHECK all ≥ 0; **CHECK `free_sold + free_held + allotted <= total`**                                                                                                                           | SELECT: as properties. UPDATE: `org_id = cur OR app_agency_has_property(property_id)` + trigger `room_nights_guard` (BEFORE UPDATE, see below): agencies may change only `free_sold`/`free_held`/`updated_at` (they consume counters, never edit ARI). INSERT/DELETE: `org_id = cur`. |
| `rate_plan_nights` | `org_id`, `property_id`, `rate_plan_id`, `room_type_id`, `night date`, `price_minor bigint not null`, `min_los int not null default 1`, `cta bool default false`, `ctd bool default false`                                                                                                                                                                                                                                                                                                                                                                                              | PK `(rate_plan_id, room_type_id, night)`; CHECK `price_minor > 0`, `min_los >= 1`                                                                                                                                          | SELECT: as properties; writes: `org_id = cur`. Only base plans have rows; derived plans (NONREF) inherit price (by rule) and restrictions from the parent.                                                                                                                                                |
| `contracts`        | `id`, `org_id` (= hotel group), `agency_org_id uuid not null`, `property_id`, `discount_bps int not null`, `allows_free_sale bool not null`, `release_days int not null`, `created_at`                                                                                                                                                                                                                                                                                                                                                                                                  | UNIQUE `(property_id, agency_org_id)`; CHECK `discount_bps between 0 and 10000`, `release_days >= 0`                                                                                                                       | SELECT: `org_id = cur OR agency_org_id = cur`. Writes: `org_id = cur`.                                                                                                                                                                                                                                    |
| `agency_settings`  | `org_id pk`, `markup_bps int not null`, `currency char(3)`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | CHECK `markup_bps >= 0`                                                                                                                                                                                                    | `org_id = cur`                                                                                                                                                                                                                                                                                            |
| `allotment_nights` | `org_id` (hotel), `agency_org_id`, `contract_id fk`, `room_type_id`, `night date`, `allotted int`, `sold int default 0`, `held int default 0`, `released_at timestamptz null`                                                                                                                                                                                                                                                                                                                                                                                                           | PK `(contract_id, room_type_id, night)`; CHECK ≥ 0; **CHECK `sold + held <= allotted`**                                                                                                                                    | SELECT: `org_id = cur OR agency_org_id = cur`. UPDATE: same + trigger `allotment_nights_guard` (BEFORE UPDATE, see below): agency may change only `sold`/`held`. INSERT/DELETE: `org_id = cur`.                                                                                                                                      |
| `bookings`         | `id`, `ref text unique` (e.g. `BK-7F3K2Q`), `hotel_org_id`, `agency_org_id`, `property_id`, `room_type_id`, `rate_plan_id`, `contract_id`, `check_in date`, `check_out date`, `rooms int`, `guest_name text`, `status text`, `hold_expires_at timestamptz not null`, `currency char(3)`, `price_total_minor bigint`, `net_total_minor bigint`, `sell_total_minor bigint`, `penalty_net_minor bigint null`, `penalty_sell_minor bigint null`, `payment_charge_id text null`, `created_by uuid`, `created_at`, `confirmed_at`, `cancelled_at`, `expired_at`, `sandbox bool default false` | CHECK `check_out > check_in`, `rooms >= 1`, status in (`held`,`confirmed`,`cancelled`,`expired`); index `(status, hold_expires_at) where status='held'`; index `(hotel_org_id, created_at)`, `(agency_org_id, created_at)` | **Two-sided**: SELECT/UPDATE `hotel_org_id = cur OR agency_org_id = cur` (`app_rw` has no DELETE on `bookings` or `booking_nights`: cancelled and expired rows stay as history). INSERT has its own policy: `WITH CHECK ((hotel_org_id = cur OR (agency_org_id = cur AND app_agency_has_property(property_id))) AND EXISTS (contract with this property_id, org_id = hotel_org_id, agency_org_id = agency_org_id))`, so an agency can only book properties it has a contract with, and the row can't name a foreign hotel or agency.                                                                                                                                                                                                                                   |
| `booking_nights`   | `booking_id fk`, `hotel_org_id`, `agency_org_id`, `night date`, `source text` (`allotment`/`free`), `price_minor`, `net_minor`, `sell_minor`                                                                                                                                                                                                                                                                                                                                                                                                                                            | PK `(booking_id, night)`                                                                                                                                                                                                   | two-sided                                                                                                                                                                                                                                                                                                 |
| `booking_events`   | `id`, `seq identity`, `booking_id`, `hotel_org_id`, `agency_org_id`, `type text`, `from_status text null`, `to_status text not null`, `actor_user_id uuid null` (null = system), `data jsonb not null default '{}'`, `created_at`                                                                                                                                                                                                                                                                                                                                                       | index `(booking_id, seq)`                                                                                                                                                                                                  | two-sided SELECT/INSERT; INSERT also requires the booking to exist (visible to the caller) with the same two orgs. **Append-only**: app_rw INSERT, SELECT; trigger rejects UPDATE/DELETE. `data` never contains money.                                                                                                                                                                              |
| `psp_charges`      | `booking_id uuid pk`, `amount_minor bigint`, `currency char(3)`, `token text`, `created_at`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |                                                                                                                                                                                                                            | **Not a tenant table**: it simulates the payment provider's own storage. No RLS; app_rw INSERT, SELECT. Read and written only through the provider's **own `app_rw` pool** (`max: 5`, autocommit), never the request pool, so a charge survives the confirm tx rolling back and confirm never waits on a second connection from the pool it already holds one of (§5.5).                                                                                                 |
| `channel_inbox`    | `event_id uuid pk`, `type text`, `received_at`, `payload jsonb`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |                                                                                                                                                                                                                            | **Not a tenant table**: the mock channel manager's storage. No RLS; app_rw INSERT, SELECT.                                                                                                                                                                                                                |

`organizations` (booking DB extra policy): SELECT also when a contract links `organizations.id` and the current org in either direction (so each side sees the other's name only).

**Guard triggers** (`room_nights_guard`, `allotment_nights_guard`, BEFORE UPDATE, plpgsql, SECURITY INVOKER):

```sql
IF app_current_org() IS NULL THEN RETURN NEW; END IF;          -- app_jobs and app_owner have no org: sweeper, release job, seed
IF app_current_org() <> NEW.org_id THEN                         -- an agency session (NEW.org_id is the hotel group)
  IF NEW.total <> OLD.total OR NEW.allotted <> OLD.allotted     -- room_nights; allotment_nights checks every column except sold/held
     OR NEW.stop_sell <> OLD.stop_sell OR ... THEN
    RAISE EXCEPTION '... is read-only for agencies' USING ERRCODE = '42501';
  END IF;
END IF;
RETURN NEW;
```

The NULL check comes first because `NULL <> org_id` is NULL, and a guard written the other way round would either block the jobs or let NULL through by accident. Tested in `test/guard-triggers.test.ts`: an agency session can't change ARI columns, and the sweeper and the release job (no org) pass both guards.

Grants for `app_jobs` (booking): SELECT, UPDATE on `bookings`, `room_nights`, `allotment_nights`; SELECT on `booking_nights`, `contracts`, `properties`, `room_types`; INSERT on `booking_events`, `outbox_events`; outbox grants from §2.2; SELECT, DELETE on `idempotency_keys`. Inventory `app_jobs`: SELECT, DELETE on `idempotency_keys` only.

### 5.2 State machine

`held → confirmed` (confirm), `held → cancelled` (cancel), `held → expired` (sweeper), `confirmed → cancelled` (cancel). Registry: `BOOKING_TRANSITIONS: Record<BookingStatus, readonly BookingStatus[]>`. Every change writes one `booking_events` row and one `outbox_events` row in the same transaction (BKG-06, BKG-07). Event types: `held`, `confirmed`, `cancelled`, `expired`.

### 5.3 Domain rules (pure, unit tested)

- **Price of a night** for rate plan `p`: base plan → `rate_plan_nights.price_minor`; derived → `applyBps(parentPrice, derived_adjustment_bps)` (NONREF = BAR −10 % → `-1000`).
- **Net** = `applyBps(price, -discount_bps)` per night (discount applies to the chosen plan's public price, A-09). **Sell** = `applyBps(net, markup_bps)`. **Margin** = sell − net. Totals = Σ nightly × rooms.
- **Restrictions** (`evaluateRestrictions(stay, nights) → Reason[]`), reasons in this order: `STOP_SELL` (any night `stop_sell`), `NO_AVAILABILITY` (any night has fewer than `rooms` left for this caller), `CTA` (arrival night `cta`), `CTD` (row for the check-out date has `ctd`; missing row = no CTD), `MIN_LOS` (nights < arrival night's `min_los`). Missing `room_nights`/`rate_plan_nights` row for a stay night → `NO_AVAILABILITY`. Bookable iff no reasons.
- **Rooms left** per night (one pure function shared by search and hold, so they always agree): hotel users → `freeLeft = total − allotted − free_sold − free_held`; agency users → `max(allotmentLeft, contract.allows_free_sale ? freeLeft : 0)` — **never the sum**, because a night is served from one pool — with `allotmentLeft = released ? 0 : allotted − sold − held`. Option value `roomsLeft` = min over nights. `NO_AVAILABILITY` iff some night's value `< rooms`.
- **Source per night** on hold: from the agency's allotment if `allotmentLeft ≥ rooms`, else free sale if allowed and `freeLeft ≥ rooms`, else `NO_AVAILABILITY`. A stay may mix sources across nights, never within a night. Test (in `bkg-01`): `allotmentLeft < rooms`, `freeLeft < rooms`, `allotmentLeft + freeLeft ≥ rooms` → `NO_AVAILABILITY` in both search and hold.
- **Cancellation penalty** (`cancellationPolicies` registry keyed by `cancellation_policy`), with `today = localDate(property.time_zone, now)`:
  - `FLEX_2D_FIRST_NIGHT`: free iff `today <= check_in − 2 days`; otherwise the first night (net and sell of night 1 × rooms).
  - `NON_REFUNDABLE`: the whole stay.
  - Cancelling a `held` booking: always 0.
- **Allotment release**: an unreleased allotment night with `night − release_days <= localDate(tz)` is released: `allotted := sold + held`, `room_nights.allotted -= (old allotted − (sold + held))`, `released_at = now()`. Cancel and expiry **never write `allotted`** (in `allotment_nights` or `room_nights`); they only decrement `sold`/`held`, which the guards allow for agencies. The release job is the only writer of `allotted` after release: on every run it also **reconciles** released rows where `allotted > sold + held`, shrinking them to `sold + held` and returning the difference to free sale (`room_nights.allotted -= diff`). So a cancelled room on a released night goes back to free sale within `ALLOTMENT_RELEASE_INTERVAL_MS`.

### 5.4 Concurrency

Lock order: **`bookings`** row → **`room_nights`** ordered by `(room_type_id, night)` → **`allotment_nights`** ordered by `(contract_id, room_type_id, night)`. Every writer (hold, confirm, cancel, sweeper, allotment release, ARI update, allotment edit) follows it.

- **Hold**: lock all stay nights in `room_nights` (`SELECT … FOR UPDATE ORDER BY night`), then the agency's allotment rows; evaluate every night; then increment `free_held`/`held` per night; insert booking (`held`, `hold_expires_at = now() + HOLD_TTL_SECONDS`), nights, event, outbox. All or nothing.
- **Confirm**: lock booking; `status = held` and `hold_expires_at > now()` else 409 `HOLD_EXPIRED` (if past expiry, still held) or `INVALID_TRANSITION`; call `PaymentProvider.charge({ bookingId, amount: sellTotal, token })` (idempotent by booking id); then lock nights, move held → sold, set `confirmed`, event, outbox. The row lock on the booking is held across the provider call (A-11).
- **Batch lock order** (sweeper and release job): after claiming the batch, lock the **union** of the batch's `room_nights` rows in one query ordered by `(room_type_id, night)`, then the union of its `allotment_nights` rows in one query ordered by `(contract_id, room_type_id, night)`, and only then update. Locking booking by booking would break the global order (booking 1's 20 May before booking 2's 18 May) and can deadlock with a hold. (Processing one booking per transaction is the allowed alternative.)
- **Sweeper** (`app_jobs`, every `SWEEPER_INTERVAL_MS`): `SELECT id FROM bookings WHERE status='held' AND hold_expires_at <= now() ORDER BY hold_expires_at LIMIT 100 FOR UPDATE SKIP LOCKED`; lock nights per the batch lock order; release each booking's nights (`free_held` / allotment `held` −= rooms; never `allotted`), set `expired`, event (actor null), outbox (org = hotel). One tx per batch.
- **Allotment release job** (`app_jobs`, every `ALLOTMENT_RELEASE_INTERVAL_MS`): find candidates (unreleased rows due for release, plus released rows with `allotted > sold + held`), lock their `room_nights` then `allotment_nights` per the batch lock order, re-check under lock, release / reconcile (§5.3); one `ari.updated` event (`reason: 'release'`) per property touched.

### 5.5 Payment provider (fake)

`PaymentProvider.charge({ bookingId, amountMinor, currency, token }) → { chargeId }` (`chargeId = ch_<bookingId>`; one charge per booking). Idempotent: if a `psp_charges` row exists for the booking, return it (any token). Otherwise by token: `tok_ok` → insert, return; `tok_declined` → throw `PaymentDeclined` (402 `PAYMENT_DECLINED`, nothing stored); `tok_timeout` → insert the charge, then throw `PaymentTimeout` (504 `PAYMENT_TIMEOUT`). Other tokens never reach the provider: the `ConfirmRequest` schema rejects them → 400 `VALIDATION_FAILED`. 504 isn't stored by idempotency, so the client's retry with the same key re-executes confirm, finds the charge, and confirms: one charge, one confirmation (BKG-05).

The provider reads and writes `psp_charges` through **its own pool** (`createPool(DATABASE_URL, { max: 5, applicationName: 'booking-psp' })`, autocommit statements, `INSERT … ON CONFLICT (booking_id) DO NOTHING` then `SELECT`), never the request pool: confirm already holds one request connection, and waiting for a second from the same pool would hang once enough confirms run at once.

Out of scope (A-27): if a `tok_timeout` charge went through and the hold expires before the client retries, the retry gets `HOLD_EXPIRED` and the charge would need a void or refund.

### 5.6 Roles and permissions

Permissions (`BookingPermission`): `property.read`, `ari.read`, `ari.write`, `contract.read`, `allotment.read`, `allotment.write`, `availability.search`, `booking.read`, `booking.create`, `booking.confirm`, `booking.cancel`, `channel.read`, `demo.race`.

| Permission                                                  | hotel_admin | revenue_manager | front_desk | agency_manager            | agency_agent |
| ----------------------------------------------------------- | ----------- | --------------- | ---------- | ------------------------- | ------------ |
| property.read, availability.search, booking.read, demo.race | ✓           | ✓               | ✓          | ✓                         | ✓            |
| ari.read                                                    | ✓           | ✓               | ✓          | ✓ (contracted, read-only) | –            |
| ari.write, allotment.write                                  | ✓           | ✓               | –          | –                         | –            |
| contract.read, allotment.read                               | ✓           | ✓               | –          | ✓ (own)                   | –            |
| booking.create, booking.confirm                             | –           | –               | –          | ✓                         | ✓            |
| booking.cancel                                              | ✓           | –               | –          | ✓                         | –            |
| channel.read                                                | ✓           | ✓               | –          | –                         | –            |

Booking roles are unscoped (scope type `property` exists in the model but isn't seeded, A-05). Hotel users don't create bookings (A-08).

### 5.7 Field visibility

Money field groups, applied by key in every resource below:

| Group  | Keys                                            | hotel_admin | revenue_manager | front_desk | agency_manager | agency_agent |
| ------ | ----------------------------------------------- | ----------- | --------------- | ---------- | -------------- | ------------ |
| price  | `price`, `priceTotal`, `discountBps`            | ✓           | ✓               | –          | ✓              | –            |
| net    | `net`, `netTotal`, `penaltyNet`                 | ✓           | ✓               | –          | ✓              | –            |
| sell   | `sell`, `sellTotal`, `penaltySell`, `markupBps` | –           | –               | –          | ✓              | ✓            |
| margin | `margin`, `marginTotal`                         | –           | –               | –          | ✓              | –            |

Resources: `AvailabilityOption` (+ nested `nights[] → PricedNight`), `Booking`, `BookingSummary`, `BookingNight`, `CancellationQuote`, `AriCell`, `Contract`. Hotel users never receive a sell or margin key; `agency_agent` never receives net, price or margin; `front_desk` receives no money key (BKG-11). Channel payloads carry net only.

### 5.8 Endpoints

Auth, `/me`, `/health`, `/ready` as in §4.7.

| Method | Path                               | Permission           | Idem | Request → Response                                                                                                                                                                                                                                                         | Errors                                                                            |
| ------ | ---------------------------------- | -------------------- | ---- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| GET    | `/properties`                      | property.read        |      | → `Property[]`                                                                                                                                                                                                                                                             |                                                                                   |
| GET    | `/properties/:id`                  | property.read        |      | → `PropertyDetail {property, roomTypes, ratePlans}`                                                                                                                                                                                                                        | NOT_FOUND                                                                         |
| GET    | `/ari`                             | ari.read             |      | query `AriQuery {propertyId, from, to}` (≤ 62 nights) → `AriGrid {roomTypes, ratePlans, cells: AriCell[]}` (Serialize `AriCell`)                                                                                                                                           | VALIDATION_FAILED                                                                 |
| POST   | `/ari/updates`                     | ari.write            | yes  | `AriUpdateRequest {propertyId, roomTypeId, ratePlanId?, from, to, weekdays?: (1..7)[], set: {total?, stopSell?, priceMinor?, minLos?, cta?, ctd?}}` → 200 `AriUpdateResult {nightsChanged}`; single night = `from == to`. Price/restriction keys need a base `ratePlanId`. | CAPACITY_BELOW_USAGE, DERIVED_RATE_PLAN_READ_ONLY                                 |
| GET    | `/contracts`                       | contract.read        |      | → `Contract[]` (hotel: its contracts with `agencyName`; agency: its own with `propertyName`)                                                                                                                                                                               |                                                                                   |
| GET    | `/contracts/:id/allotments`        | allotment.read       |      | query `{from, to}` → `AllotmentGrid {rows: [{roomTypeId, night, allotted, sold, held, released}]}`                                                                                                                                                                         | NOT_FOUND                                                                         |
| POST   | `/contracts/:id/allotments`        | allotment.write      | yes  | `AllotmentSetRequest {roomTypeId, from, to, rooms}` → 200 `AllotmentGrid`                                                                                                                                                                                                  | NO_AVAILABILITY (carve-out > free capacity), CAPACITY_BELOW_USAGE                 |
| GET    | `/availability`                    | availability.search  |      | query `AvailabilityQuery {propertyId, checkIn, checkOut, rooms}` → `AvailabilityResult {options: AvailabilityOption[]}` (one per room type × rate plan, with `bookable`, `reasons`, `roomsLeft`, `nights`, totals)                                                         | VALIDATION_FAILED, NOT_FOUND                                                      |
| POST   | `/bookings`                        | booking.create       | yes  | `HoldRequest {propertyId, roomTypeId, ratePlanId, checkIn, checkOut, rooms, guestName}` → 201 `Booking` (`held`)                                                                                                                                                           | NO_AVAILABILITY, RESTRICTION_VIOLATED (with `reasons`)                            |
| POST   | `/bookings/:id/confirm`            | booking.confirm      | yes  | `ConfirmRequest {paymentToken: 'tok_ok' \| 'tok_declined' \| 'tok_timeout'}` → 200 `Booking` | HOLD_EXPIRED, INVALID_TRANSITION, PAYMENT_DECLINED, PAYMENT_TIMEOUT, VALIDATION_FAILED (other token) |
| GET    | `/bookings/:id/cancellation-quote` | booking.read         |      | → `CancellationQuote {penaltyNet, penaltySell, free, policy, localDate}`                                                                                                                                                                                                   | NOT_FOUND                                                                         |
| POST   | `/bookings/:id/cancel`             | booking.cancel       | yes  | `{}` → 200 `Booking`                                                                                                                                                                                                                                                       | INVALID_TRANSITION                                                                |
| GET    | `/bookings`                        | booking.read         |      | query `{status?, propertyId?, cursor?, limit?}` → `page(BookingSummary)`                                                                                                                                                                                                   |                                                                                   |
| GET    | `/bookings/:id`                    | booking.read         |      | → `BookingDetail {booking, nights, events}`                                                                                                                                                                                                                                | NOT_FOUND                                                                         |
| GET    | `/channel/events`                  | channel.read         |      | query `{status?, cursor?, limit?}` → `page(ChannelEvent {id, type, status, attempts, createdAt, deliveredAt, lastError, deliveries[]})`                                                                                                                                    |                                                                                   |
| POST   | `/mock-channel/inbox`              | public, HMAC         | no   | header `X-Signature: sha256=<hex hmac of raw body>` with `CHANNEL_WEBHOOK_SECRET`, `X-Event-Id`; body = outbox event envelope → 200 `{received, duplicate}`                                                                                                                | 401 bad signature; 503 simulated failure (`MOCK_CHANNEL_FAILURE_RATE`, demo only) |
| POST   | `/demo/race`                       | demo.race, DEMO_MODE | no (`@SkipIdempotency`, `@NoRequestTx`) | `BookingRaceRequest {attempts 1..100, rooms 1..20}` → 200 `RaceResult`                                                                                                                                                                                                     | NOT_FOUND                                                                         |

`HOLD_EXPIRED` vs `INVALID_TRANSITION`: a `held` booking past `hold_expires_at` (sweeper not run yet) → `HOLD_EXPIRED`; an `expired` booking → `HOLD_EXPIRED` too (clearer for clients); other illegal moves → `INVALID_TRANSITION`.

Mock channel (`@Public() @SkipIdempotency() @NoRequestTx()`, raw body via Nest `rawBody: true`): verifies HMAC (constant-time), then with probability `MOCK_CHANNEL_FAILURE_RATE` (only when `DEMO_MODE`) returns 503 **before** storing; else `INSERT … ON CONFLICT (event_id) DO NOTHING` → `duplicate = rowCount === 0`. No side effect is applied twice (BKG-07).

Race demo: the route is `@NoRequestTx()` + `@SkipIdempotency()`, so it runs outside any request transaction and the handler owns its transactions. Target property: the first property of the caller's hotel group (hotel users) or the first contracted property (agency users).

1. **Setup** commits in its own tx **in the hotel group's tenant context** (org = the property's hotel org, user = the caller; an agency session can't create room types): a `sandbox` room type with `rooms` rooms on `today + 60` and a BAR price.
2. **Attempts**: fire `attempts` one-night, one-room holds concurrently through the real `BookingService.hold`, each in its own `runInTenantTx` **as the agency user**: the caller (agency caller) or the seeded free-sale agency's manager, Theo (hotel caller). Attempts use a **dedicated `app_rw` pool** (`createPool(DATABASE_URL, { max: 20, applicationName: 'booking-race' })`, created once by the demo module), so a race can't starve normal requests.
3. **Cleanup** runs last, in its own tx in the hotel group's context: cancel every successful hold (legal `held → cancelled`) and leave the room type `sandbox = true` (hidden from lists).

`expected = min(attempts, rooms)`.

### 5.9 Invariants

| ID     | Rule                                                                         | Enforced by                                                      | Test                                                |
| ------ | ---------------------------------------------------------------------------- | ---------------------------------------------------------------- | --------------------------------------------------- |
| BKG-01 | sold + held ≤ total; allotment usage ≤ allotment; free usage ≤ free capacity; counters = Σ bookings | CHECKs on `room_nights` / `allotment_nights` + locked evaluation; the test also asserts, after a mixed run (holds, confirms, cancels, expiries, release), that `room_nights.free_held/free_sold` and `allotment_nights.held/sold` equal the sums of `booking_nights` of `held` / `confirmed` bookings per source (helper `inventoryCounterMismatches(tx)`, like the inventory integrity check; empty = ok) | `test/bkg-01-capacity.test.ts`                      |
| BKG-02 | N concurrent holds for last K → exactly K; multi-night all or nothing        | lock order + single tx per hold                                  | `test/bkg-02-concurrent-holds.test.ts`              |
| BKG-03 | Agency never consumes another agency's allotment                             | allotment rows keyed by contract; RLS on `allotment_nights`      | `test/bkg-03-allotment-isolation.test.ts`           |
| BKG-04 | Expired holds release inventory; expired hold can't be confirmed             | sweeper + confirm check under booking lock                       | `test/bkg-04-hold-expiry.test.ts`                   |
| BKG-05 | Retry confirm (incl. after `tok_timeout`) → one charge, one confirmation     | idempotency + idempotent provider                                | `test/bkg-05-confirm-idempotent.test.ts`            |
| BKG-06 | Only legal transitions; every change has an audit event                      | transition registry + event in same tx                           | `test/bkg-06-state-machine.test.ts`                 |
| BKG-07 | Exactly one outbox event per committed change; receiver dedupes              | outbox in same tx; inbox PK                                      | `test/bkg-07-outbox.test.ts`                        |
| BKG-08 | MIN_LOS, CTA, CTD, STOP_SELL enforced                                        | `evaluateRestrictions` on search and hold                        | `test/bkg-08-restrictions.test.ts` (+ unit)         |
| BKG-09 | Penalty follows plan at property-local date                                  | policy registry + `localDate`                                    | `test/bkg-09-cancellation-penalty.test.ts` (+ unit) |
| BKG-10 | Hotel group sees bookings at its properties; agency only its own             | two-sided RLS                                                    | `test/bkg-10-booking-isolation.test.ts`             |
| BKG-11 | Field visibility per role                                                    | field serializer                                                 | `test/bkg-11-field-visibility.test.ts`              |

Also in booking-api: `test/guard-triggers.test.ts` (§5.1 guard triggers; agency can't edit ARI; sweeper and release job pass both guards).

Shared tests live in `packages/tenancy/test/`: `ten-01-rls-isolation.test.ts`, `ten-02-no-context-fails-closed.test.ts`, `ten-03-scoped-roles.test.ts`, `ten-04-field-visibility.test.ts` (against a tiny test schema + registry inside the package).

---

## 6. Error codes

`ERROR_CODES` in `@repo/contracts` maps code → `{ status, title, description }`; problem `type` = `https://github.com/imehdi79/resume_projects/blob/main/docs/errors.md#<code in lower case>` (e.g. `#no_availability`, the anchor GitHub gives a `## NO_AVAILABILITY` heading); helper `problemTypeUri(code)` in `@repo/contracts`. `docs/errors.md` is **generated** from `ERROR_CODES` by `packages/contracts/scripts/gen-errors-doc.mjs` (reads the built `dist`, writes one `## CODE` heading per code with status, title and description; root script `pnpm docs:errors`), never hand-edited. `title` = fixed per code, `instance` = request path, `detail` = human sentence, `errors?` = field errors.

| Code                     | Status |     | Code                        | Status |
| ------------------------ | ------ | --- | --------------------------- | ------ |
| VALIDATION_FAILED        | 400    |     | INSUFFICIENT_STOCK          | 409    |
| IDEMPOTENCY_KEY_REQUIRED | 400    |     | LOT_REQUIRED                | 422    |
| UNAUTHENTICATED          | 401    |     | LOT_NOT_ALLOWED             | 422    |
| INVALID_CREDENTIALS      | 401    |     | LOT_EXPIRED                 | 422    |
| FORBIDDEN                | 403    |     | APPROVER_SAME_AS_REQUESTER  | 409    |
| FIELD_NOT_WRITABLE       | 403    |     | NO_AVAILABILITY             | 409    |
| NOT_FOUND                | 404    |     | RESTRICTION_VIOLATED        | 409    |
| INVALID_TRANSITION       | 409    |     | HOLD_EXPIRED                | 409    |
| REQUEST_IN_PROGRESS      | 409    |     | CAPACITY_BELOW_USAGE        | 409    |
| IDEMPOTENCY_KEY_REUSED   | 422    |     | DERIVED_RATE_PLAN_READ_ONLY | 422    |
| CONCURRENCY_CONFLICT     | 503    |     | PAYMENT_DECLINED            | 402    |
| INTERNAL                 | 500    |     | PAYMENT_TIMEOUT             | 504    |

`RESTRICTION_VIOLATED` problems include `reasons: RestrictionReason[]` as an extension member. Zod validation failures → 400 `VALIDATION_FAILED` with `errors: [{ path: 'qty', message }]`. Rows hidden by RLS are `NOT_FOUND` (never 403). Outside `NODE_ENV=development` no stack traces; 500s log the stack with the request id.

---

## 7. Outbox events (booking-api)

Envelope (also the channel POST body): `{ id, type, occurredAt, orgId, aggregateType, aggregateId, payload }`. Schemas in contracts (`OutboxEnvelope`, discriminated union on `type`).

| Type                | Emitted by                                                 | Payload                                                                                          |
| ------------------- | ---------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| `booking.held`      | hold                                                       | `{ bookingId, ref, propertyId, roomTypeId, checkIn, checkOut, rooms, holdExpiresAt }`            |
| `booking.confirmed` | confirm                                                    | above + `{ netTotal: Money }`                                                                    |
| `booking.cancelled` | cancel                                                     | `{ bookingId, ref, penaltyNet: Money }`                                                          |
| `booking.expired`   | sweeper                                                    | `{ bookingId, ref }`                                                                             |
| `ari.updated`       | `POST /ari/updates`, allotment edit, allotment release job | `{ propertyId, roomTypeId?, ratePlanId?, from, to, weekdays?, fields: string[], reason: 'manual' \| 'allotment' \| 'release' }` |

`orgId` of every event (and of its `outbox_deliveries` rows) is the property's hotel group, also when an agency session emits it (§2.2 "Outbox ownership").

One committed command → exactly one event (a bulk ARI update is one event).

**Relay** (`app_jobs` pool). No transaction stays open across an HTTP call:

1. **Claim** in a short tx: `SELECT … WHERE status='pending' AND next_attempt_at <= now() ORDER BY seq LIMIT OUTBOX_BATCH_SIZE (20) FOR UPDATE SKIP LOCKED`, then push the claimed rows' `next_attempt_at` to `now() + 30 s` (the lease: if this instance dies, another claims them after it), commit.
2. **Deliver** the batch concurrently, outside any transaction: HTTP POST to `CHANNEL_WEBHOOK_URL`, timeout 5 s (well inside the lease), HMAC header.
3. **Record** each result in its own short tx: insert an `outbox_deliveries` row (`org_id` copied from the event); success → `status = 'delivered'`, `delivered_at`; failure → `attempts += 1`, `next_attempt_at = now() + backoffMs(attempts)` (base 1 s, ×2, cap 5 min, full jitter), or `dead` when `attempts >= OUTBOX_MAX_ATTEMPTS`; `last_error`.

A lease that expires mid-delivery (it can't with a 5 s timeout) would only cause a duplicate delivery, which the receiver dedupes (BKG-07).

---

## 8. Ports, env vars, URLs

| Thing         | Local                              | Production                                                            |
| ------------- | ---------------------------------- | --------------------------------------------------------------------- |
| inventory-api | `http://localhost:4101`            | `https://inventory-api.mehdify.com`                                   |
| booking-api   | `http://localhost:4102`            | `https://booking-api.mehdify.com`                                     |
| inventory-web | `http://localhost:5173`            | `https://inventory-engine.pages.dev`, `https://inventory.mehdify.com` |
| booking-web   | `http://localhost:5174`            | `https://booking-engine-xj6.pages.dev`, `https://booking.mehdify.com` |
| Postgres      | `localhost:15432` (`POSTGRES_PORT`; 5432 inside compose) | compose-internal only                                                 |

API ports are 4101/4102 everywhere (host, containers, compose, docs), not BRIEF §3's 3001/3002: Windows reserves TCP 2964–3063 on the dev machine (A-25). Before changing a port, run `netsh interface ipv4 show excludedportrange protocol=tcp` (the reserved ranges can move after a reboot); 4101/4102, 5173/5174, 5179 (inventory-web Playwright) and 15432 were clear on 2026-12-02; 5432 was not (5340–5439 is reserved), so the host maps Postgres to 15432. The web apps' dev API URL comes from the committed `apps/*-web/.env.development` (`VITE_API_URL=http://localhost:4101` / `4102`).

API env (validated with Zod at startup in `loadConfig`; bad config → print issues, exit 1):

| Var                             | Type / default                                   | Apps    |
| ------------------------------- | ------------------------------------------------ | ------- |
| `NODE_ENV`                      | `development` \| `test` \| `production`          | both    |
| `PORT`                          | int, 4101 / 4102                                 | both    |
| `DATABASE_URL`                  | url (app_rw)                                     | both    |
| `DATABASE_URL_JOBS`             | url (app_jobs)                                   | both    |
| `DATABASE_URL_OWNER`            | url (app_owner); only migrate/seed/reset read it | both    |
| `JWT_SECRET`                    | string ≥ 32 chars                                | both    |
| `JWT_ISSUER`                    | string, `inventory-api` / `booking-api`          | both    |
| `DEMO_MODE`                     | `true`/`false`, default `false`                  | both    |
| `CORS_ORIGINS`                  | comma list, default `http://localhost:5173,http://localhost:5174` | both    |
| `LOG_LEVEL`                     | pino level, `info`                               | both    |
| `HOLD_TTL_SECONDS`              | int, 600                                         | booking |
| `SWEEPER_INTERVAL_MS`           | int, 30000                                       | booking |
| `ALLOTMENT_RELEASE_INTERVAL_MS` | int, 60000                                       | booking |
| `OUTBOX_RELAY_INTERVAL_MS`      | int, 2000                                        | booking |
| `OUTBOX_BATCH_SIZE`             | int, 20                                          | booking |
| `OUTBOX_MAX_ATTEMPTS`           | int, 8                                           | booking |
| `CHANNEL_WEBHOOK_URL`           | url, local `http://localhost:4102/mock-channel/inbox` | booking |
| `CHANNEL_WEBHOOK_SECRET`        | string ≥ 16                                      | booking |
| `MOCK_CHANNEL_FAILURE_RATE`     | 0..1, 0.2                                        | booking |
| `PAYMENT_TIMEOUT_MS`            | int, 3000 (provider client timeout)              | booking |
| `JOBS_ENABLED`                  | `true`/`false`, default `true` (tests turn the intervals off and call `runOnce()`) | booking |

Web env: `VITE_API_URL`, `VITE_USE_MOCKS` (`true` → MSW). `CORS_ORIGINS` production value: `https://inventory-engine.pages.dev,https://booking-engine-xj6.pages.dev,https://inventory.mehdify.com,https://booking.mehdify.com` (+ preview subdomains matched by the regex `^https://[a-z0-9-]+\.(inventory-engine|booking-engine-xj6)\.pages\.dev$`).

---

## 9. Package public APIs

### 9.1 `@repo/contracts`

- `common/`: `Money`, `DecimalString`, `IsoDate` (`YYYY-MM-DD`), `IsoDateTime`, `Uuid`, `page(schema)`, `CursorQuery`, `ProblemDetails`, `ERROR_CODES` (`as const` map code → `{ status, title, description }`), `type ErrorCode`, `problemTypeUri(code)`, `localDate(tz, now)`, `addDays(date, n)`, `nightsBetween(checkIn, checkOut)`, `roundHalfAwayFromZero`, `applyBps`.
- `auth/`: `LoginRequest`, `DemoLoginRequest`, `LoginResponse {token, expiresAt, user: Me}`, `DemoUser {id, name, email, orgName, orgKind, roles: string[], can, cannot}`, `Me {userId, name, email, orgId, orgName, orgKind, roles: RoleGrant[], permissions: string[]}`, `RoleGrant`, `OrgKind`.
- `inventory/`: `InventoryRole`, `InventoryPermission`, all request/response schemas named in §4.7, `MovementType`, `ReservationStatus`, `TransferStatus`, `AdjustmentStatus`, `Pick`, `inventoryEndpoints` (registry below).
- `booking/`: `BookingRole`, `BookingPermission`, all schemas named in §5.8, `BookingStatus`, `RestrictionReason`, `CancellationPolicyCode`, `PaymentToken`, `OutboxEnvelope` + payloads, `bookingEndpoints`.
- Endpoint registry entry:
  ```ts
  export interface EndpointDef<P extends z.ZodType, Q extends z.ZodType, B extends z.ZodType, R extends z.ZodType> {
    method: 'GET' | 'POST'; path: string;            // '/items/:itemId'
    params?: P; query?: Q; body?: B; response: R; successStatus: 200 | 201;
    permission: string | 'public' | 'authenticated';
    idempotent: boolean; errors: readonly ErrorCode[]; summary: string;
  }
  export function defineEndpoint<...>(def: EndpointDef<...>): EndpointDef<...>;
  ```
  Controllers use the registry's schemas for validation (a `ZodValidationPipe` from server-kit); web apps use it for typed calls; server-kit builds OpenAPI from it.

### 9.2 `@repo/server-kit`

```ts
// db
export type Db = NodePgDatabase;                                       // drizzle-orm/node-postgres, no schema generic
export type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];
export function createPool(url: string, opts?: { max?: number; applicationName?: string }): Pool;
export const RW_DB: unique symbol; export const JOBS_DB: unique symbol;   // Nest DI tokens (Db instances)
export const RW_POOL: unique symbol; export const JOBS_POOL: unique symbol;
export function isRetryablePgError(err: unknown): boolean;            // 40001, 40P01
export function withRetry<T>(fn: () => Promise<T>, opts?: { attempts?: number }): Promise<T>; // default 3
export function runJobTx<T>(jobsDb: Db, fn: (tx: Tx) => Promise<T>): Promise<T>;
export function applyRepeatableSql(ownerPool: Pool, dirs: string[]): Promise<void>;   // used by db:migrate

// errors
export class AppError extends Error {
  constructor(code: ErrorCode, opts?: { detail?: string; errors?: { path: string; message: string }[]; extensions?: Record<string, unknown>; cause?: unknown });
  readonly code: ErrorCode; readonly status: number;
}
export class ProblemFilter implements ExceptionFilter {}             // AppError | HttpException | ZodError | unknown → problem+json
export class ZodValidationPipe implements PipeTransform { constructor(schema: z.ZodType) }

// config
export const baseEnvSchema: z.ZodObject<...>;                         // the "both" rows of §8
export function loadConfig<S extends z.ZodType>(schema: S, env?: NodeJS.ProcessEnv): z.infer<S>;
export const APP_CONFIG: unique symbol;

// http
export function Public(): MethodDecorator & ClassDecorator;
export function SkipIdempotency(): MethodDecorator;
export const IDEMPOTENCY_HEADER = 'idempotency-key';
export function canonicalJson(value: unknown): string;
export function requestHash(input: { method: string; path: string; userId: string; body: unknown }): string;
export class HealthModule { static forRoot(): DynamicModule }      // /health, /ready (SELECT 1 on RW pool)
export function buildOpenApiDocument(endpoints: Record<string, EndpointDef>, info: { title: string; version: string }): OpenAPIObject;
export function mountDocs(app: INestApplication, doc: OpenAPIObject): void;   // /docs + /docs/openapi.json
export function corsOptions(origins: string[], patterns?: RegExp[]): CorsOptions;
export class LoggingModule { static forRoot(level: string): DynamicModule } // nestjs-pino; mixin adds requestId, orgId, userId from ALS

// idempotency (storage primitives; orchestration is in @repo/tenancy)
export type ClaimResult =
  | { kind: 'claimed'; lockToken: string }
  | { kind: 'replay'; status: number; body: unknown }
  | { kind: 'in_progress' } | { kind: 'mismatch' };
export const idempotencyStore: {
  claim(tx: Tx, a: { orgId: string; userId: string; key: string; requestHash: string; lockMs?: number }): Promise<ClaimResult>;
  complete(tx: Tx, a: { orgId: string; key: string; lockToken: string; status: number; body: unknown }): Promise<boolean>;
  release(tx: Tx, a: { orgId: string; key: string; lockToken: string }): Promise<void>;
  purgeExpired(jobsTx: Tx): Promise<number>;
};

// outbox
export interface OutboxEventInput { orgId: string; type: string; aggregateType: string; aggregateId: string; payload: unknown }
export function enqueueOutbox(tx: Tx, e: OutboxEventInput): Promise<{ id: string }>;
// id = randomUUID() generated in the app; plain INSERT, no RETURNING (an agency session can insert a hotel-owned event but not read it back, §2.2)
export interface OutboxRow { id: string; seq: string; orgId: string; type: string; aggregateType: string; aggregateId: string; payload: unknown; attempts: number; createdAt: Date }
export type DeliveryResult = { ok: true; httpStatus?: number } | { ok: false; httpStatus?: number; error: string };
export function backoffMs(attempt: number, opts?: { baseMs?: number; maxMs?: number; random?: () => number }): number;
export abstract class OutboxRelay {
  constructor(jobsDb: Db, opts: { batchSize: number; maxAttempts: number; leaseMs?: number }); // leaseMs default 30_000
  protected abstract deliver(event: OutboxRow): Promise<DeliveryResult>;     // called outside any tx
  runOnce(): Promise<{ claimed: number; delivered: number; failed: number; dead: number }>;
  // claim tx (SKIP LOCKED + lease) → commit → deliver concurrently, no tx → one short tx per result (§7)
}
// tables (Drizzle): idempotencyKeys, outboxEvents, outboxDeliveries — exported from '@repo/server-kit/schema'
```

### 9.3 `@repo/tenancy`

```ts
export type OrgKind = 'company' | 'hotel_group' | 'agency';
export interface RoleGrant {
  role: string;
  scope: { type: string; id: string } | null;
}
export interface RequestContext {
  requestId: string;
  userId: string;
  orgId: string;
  orgKind: OrgKind;
  name: string;
  roles: RoleGrant[];
}
export function getRequestContext(): RequestContext; // throws if none
export function tryGetRequestContext(): RequestContext | undefined;
export function runWithContext<T>(ctx: RequestContext, fn: () => T): T;
export function currentTx(): Tx; // tx bound by TenantRequestInterceptor or runInTenantTx
export function NoRequestTx(): MethodDecorator; // TenantRequestInterceptor opens no tx and skips idempotency (pair with @SkipIdempotency()); handler uses runInTenantTx itself

export function runInTenantTx<T>(
  db: Db,
  ctx: { orgId: string; userId: string },
  fn: (tx: Tx) => Promise<T>,
): Promise<T>;
// BEGIN; set_config('app.org_id'/'app.user_id', …, true); fn; COMMIT. Binds currentTx() inside fn.

// permissions
export type RolePermissionRegistry = Readonly<Record<string, readonly string[]>>;
export type ScopeSource =
  `body.${string}` | `params.${string}` | `query.${string}` | `resolver:${string}`;
export function Can(
  permission: string,
  scope?: { scope: string; from: ScopeSource },
): MethodDecorator;
export function Authenticated(): MethodDecorator;
export function can(
  grants: RoleGrant[],
  registry: RolePermissionRegistry,
  permission: string,
  scope?: { type: string; id: string },
): boolean; // pure
export function effectivePermissions(
  grants: RoleGrant[],
  registry: RolePermissionRegistry,
): string[];
export type ScopeResolver = (a: {
  tx: Tx;
  ctx: RequestContext;
  params: Record<string, string>;
  body: unknown;
}) => Promise<string | null>;

// field policies
export interface FieldPolicy {
  restricted: Readonly<Record<string, readonly string[]>>;
  nested?: Readonly<Record<string, string>>;
}
export type FieldPolicyRegistry = Readonly<Record<string, FieldPolicy>>; // resource → policy
export type WritePolicyRegistry = Readonly<
  Record<string, Readonly<Record<string, readonly string[]>>>
>; // request schema → field → roles
export function Serialize(resource: string): MethodDecorator;
export function WritePolicy(requestSchema: string): MethodDecorator;
export function applyFieldPolicy(
  value: unknown,
  resource: string,
  roles: string[],
  registry: FieldPolicyRegistry,
): unknown; // pure, deletes keys
export function unwritableFields(
  body: unknown,
  requestSchema: string,
  roles: string[],
  registry: WritePolicyRegistry,
): string[]; // pure

// auth
export interface AuthUserRecord {
  id: string;
  orgId: string;
  orgKind: OrgKind;
  orgName: string;
  email: string;
  name: string;
  passwordHash: string;
}
export interface UserDirectory {
  findByEmail(email: string): Promise<AuthUserRecord | null>;
  findById(id: string): Promise<AuthUserRecord | null>;
  rolesFor(userId: string): Promise<RoleGrant[]>;
  listDemoUsers(): Promise<DemoUser[]>;
}
export const USER_DIRECTORY: unique symbol;
export class PgUserDirectory implements UserDirectory {} // default, via the SECURITY DEFINER functions; apps may wrap it
export function hashPassword(plain: string): Promise<string>; // argon2id
export function verifyPassword(hash: string, plain: string): Promise<boolean>;
export function signToken(
  user: AuthUserRecord,
  roles: RoleGrant[],
  cfg: { secret: string; issuer: string; ttlSeconds?: number },
): Promise<{ token: string; expiresAt: string }>;
export function verifyToken(
  token: string,
  cfg: { secret: string; issuer: string },
): Promise<RequestContext>; // requestId filled by caller

export interface TenancyModuleOptions {
  appName: string;
  roles: readonly string[];
  permissions: RolePermissionRegistry;
  fieldPolicies: FieldPolicyRegistry;
  writePolicies: WritePolicyRegistry;
  scopeResolvers: Readonly<Record<string, ScopeResolver>>;
  userDirectory?: Type<UserDirectory>; // default PgUserDirectory
}
export class TenancyModule {
  static forRoot(opts: TenancyModuleOptions): DynamicModule;
}
// registers AuthController (/auth/*), MeController (/me);
// global guards in this order: AuthGuard, PermissionGuard, FieldWriteGuard;
// global interceptors in this order (first = outermost): TenantRequestInterceptor, FieldVisibilityInterceptor (§3)
// tables (Drizzle): organizations, users, roleAssignments — exported from '@repo/tenancy/schema'
// plus publicUserColumns = { id, orgId, email, name, demoCan, demoCannot, createdAt } (every users column except password_hash);
// app_rw code selects users only via db.select(publicUserColumns).from(users) — a star select fails on the column grant
// SQL: packages/tenancy/sql/*.sql (helpers, RLS, grants, auth functions)
```

Dependency direction: `contracts` ← `server-kit` ← `tenancy` ← apps. `ui` depends only on `contracts`.

### 9.4 `@repo/ui`

As built by the scaffold (see `.claude/agents/scaffold.md`): `theme`, `UiProvider`, `AppShellLayout`, `LoginAsSwitcher`, `TryThisPanel`, `createApiClient`, `ApiError`, `newIdempotencyKey`, `useIdempotentAction`, `notifyProblem`. Frozen during Phase 2b.

---

## 10. Seed data, demo users, "Try this"

All names are fictional; emails use the reserved `.example` TLD. Password for every seeded user: `demo-pass-2026` (only works with `DEMO_MODE=true`, which the seed requires). All dates are relative to the seed run (`today`); the nightly reset re-seeds, so the demo never goes stale. Seed is deterministic (fixed UUIDs via a namespace + name, `uuidv5`-style helper) so tests and docs can reference ids.

**Volumes.** The demo is shared by every visitor until the 03:00 UTC reset, so every "Try this" step must still work after it has been run **about 50 times in a day**. The quantities below are sized for that (step consumption × 50, plus headroom).

### 10.1 Inventory

- **Kestrel Supply Co.** (`company`, EUR, threshold €500): warehouses `AMS` "Amsterdam DC" and `RTM` "Rotterdam Port".
- **Brindlewood Traders** (`company`): warehouse `LDN` "Leeds Depot", 2 items. Exists for isolation tests.
- Kestrel items (unit cost in euro cents): `SAL-500` Saline solution 500 ml (lot, 180), `GLV-NIT-M` Nitrile gloves M, box of 100 (650), `SAN-1L` Hand sanitiser 1 L (lot, 420), `COF-1KG` Coffee beans 1 kg (lot, 1850), `OAT-1L` Oat drink 1 L (lot, 145), `TAPE-50` Packing tape 50 m (210), `WRAP-23` Pallet wrap 23 µm (1290), `LBL-ROLL` Barcode labels, roll (380), `CTN-M` Shipping carton M (95), `CTN-L` Shipping carton L (140), `PAP-THM` Thermal paper roll (160), `VITC-60` Vitamin C tablets, 60 (lot, 330).
- Stock: received through the real service (so the ledger is real) — every item in AMS, most in RTM. `SAL-500` in AMS has three lots: `L-EXP` expired (today − 5) ×40, `L-NEAR` (today + 10) ×1,600 (step 2 takes 30 a run: 50 runs = 1,500), `L-LATE` (today + 120) ×400. `COF-1KG` AMS on hand 2,100 (avg €18.50; step 3 posts −40 a run: 50 runs = 2,000).
- `L-EXP` can't go through the real receipt service (it returns `LOT_EXPIRED`). The seed has one explicit **backdated path** for it: as `app_owner`, in one tx, it writes the same rows the receipt service would (the lot, a `receipt` movement at the item's seeded unit cost, the moving-average update of `items.avg_cost`/`qty_on_books`, `stock_balances`, `stock_lot_balances`), so INV-02 and the integrity check still hold (A-26). It's the only stock the seed doesn't create through a service. `TAPE-50` RTM below its reorder point. One active reservation (`SO-1042`, `GLV-NIT-M` AMS ×20), one shipped transfer (`CTN-M` AMS → RTM ×50), one pending adjustment (`WRAP-23` RTM −50 ≈ €645, requested by the RTM manager).

| User          | Email                    | Role                    | Can / can't (one line each, shown on the login screen)                                          |
| ------------- | ------------------------ | ----------------------- | ----------------------------------------------------------------------------------------------- |
| Ava Admin     | ava@kestrel.example      | admin                   | Everything, incl. valuation and integrity. / Can't approve her own large adjustments.           |
| Marco Manager | marco@kestrel.example    | warehouse_manager @ AMS | All stock ops in Amsterdam, approves others' adjustments. / Nothing in Rotterdam; no valuation. |
| Rosa Manager  | rosa@kestrel.example     | warehouse_manager @ RTM | All stock ops in Rotterdam. / Nothing in Amsterdam; no valuation.                               |
| Carl Clerk    | carl@kestrel.example     | clerk @ AMS             | Receive, issue, transfer, request adjustments in Amsterdam. / Never sees costs; can't approve.  |
| Sam Sales     | sam@kestrel.example      | sales                   | Reserve, fulfil and release stock. / No costs; no other stock moves.                            |
| Aude Auditor  | aude@kestrel.example     | auditor                 | Reads everything incl. costs, ledger and integrity. / Can't change anything.                    |
| Bram Admin    | bram@brindlewood.example | admin (Brindlewood)     | Everything in Brindlewood. / Sees nothing of Kestrel.                                           |

"Try this" (inventory):

1. Log in as **Carl**: open Stock — no cost columns. Receive 10 × `GLV-NIT-M` in Amsterdam, then try Rotterdam: 403.
2. As **Carl**, issue 30 × `SAL-500` in Amsterdam: the picks skip the expired lot and take `L-NEAR` first.
3. As **Carl**, request a −40 adjustment of `COF-1KG` (≈ €740): it waits. Log in as **Marco** and approve it.
4. Log in as **Ava**: Valuation, then Integrity check — green.
5. Race demo: 50 attempts for the last 10 units — exactly 10 green dots.

### 10.2 Booking

- **Larkspur Hotel Group** (`hotel_group`): properties `LQ` **Larkspur Quay** (Europe/Lisbon, EUR) and `LP` **Larkspur Pines** (Europe/Vienna, EUR).
  - Quay room types: `STD` Standard Double ×60 (BAR €120; step 2 books one a run: 50 runs + Bluefin's allotment + seeded bookings), `SUP` Superior ×10 (€165), `STE` Suite ×3 (€290), `FAM` Family ×4 (€210).
  - Pines room types: `STD` ×15 (€110), `SUP` ×8 (€150), `CHL` Chalet Suite ×2 (€340).
  - Rate plans per property: `BAR` (FLEX_2D_FIRST_NIGHT) and `NONREF` (NON_REFUNDABLE, derived −1000 bps).
  - ARI for 120 nights from each property's local today. Weekend nights (Fri, Sat) +20 %. Restrictions: Quay `STD` `min_los = 2` on Fridays; Quay `SUP` CTA on Sundays; Pines `STD` CTD on Mondays; Quay `STE` stop-sell on **next Friday** (the first Friday strictly after Quay's local today: the arrival night "Try this" step 1 searches, so the reason shows); Pines `CHL` sold out on `today + 7` through **real bookings** (Bluefin books and confirms both CHL rooms via the services), not by writing `free_sold = total`, so the counters always match bookings and `NO_AVAILABILITY` shows.
- **Corvid Inns** (`hotel_group`): one property `CV` "Corvid Inn Riverside" (Europe/Berlin), 2 room types, 30 nights of ARI, one contract with **Wanderlark** and one confirmed Wanderlark booking. Exists for isolation tests (Bluefin has no Corvid contract, so it can't even see the property).
- **Bluefin Travel** (`agency`, markup 1200 bps): contracts with Quay (discount 1500 bps, free sale allowed, release 7 days, allotment `STD` ×2 every night for 120 nights) and Pines (discount 1000 bps, free sale allowed, no allotment).
- **Wanderlark Tours** (`agency`, markup 1500 bps): contract with Quay (discount 1000 bps, free sale only) and with Corvid Riverside.
- Bookings: a handful across statuses (Bluefin: 2 confirmed, 1 cancelled with penalty; Wanderlark: 1 confirmed at Quay, 1 at Corvid), created through the real service.

| User           | Email                   | Role                 | Can / can't                                                                                     |
| -------------- | ----------------------- | -------------------- | ----------------------------------------------------------------------------------------------- |
| Hana Admin     | hana@larkspur.example   | hotel_admin          | Everything for Larkspur, incl. cancelling bookings. / Never sees agency sell prices or margins. |
| Rafael Revenue | rafael@larkspur.example | revenue_manager      | ARI, contracts and allotments; sees net. / Can't cancel bookings; no sell or margin.            |
| Fiona Desk     | fiona@larkspur.example  | front_desk           | Sees bookings and guests. / No money fields at all; can't edit ARI.                             |
| Maya Manager   | maya@bluefin.example    | agency_manager       | Books and cancels; sees net, sell and margin. / Can't edit hotel ARI.                           |
| Alex Agent     | alex@bluefin.example    | agency_agent         | Searches and books; sees the sell price. / No net or margin; can't cancel.                      |
| Theo Manager   | theo@wanderlark.example | agency_manager       | Books from free sale only. / Can't see Bluefin's contract or allotment.                         |
| Olga Admin     | olga@corvid.example     | hotel_admin (Corvid) | Everything for Corvid. / Sees nothing of Larkspur.                                              |

"Try this" (booking):

1. Log in as **Alex**: search Larkspur Quay, 2 nights from next Friday — sell prices only; `STE` shows `STOP_SELL` (its stop-sell is on that Friday).
2. Hold a `STD` room, watch the countdown, confirm with `tok_timeout`: the UI retries with the same key and shows "charged once".
3. Log in as **Hana**: the booking shows net only. Log in as **Fiona**: no money at all.
4. Log in as **Rafael**: ARI calendar → bulk stop-sell `SUP` on weekends next month; open Channel sync to watch retries.
5. Race demo: 50 holds for the last 5 rooms — exactly 5 green.

---

## 11. File ownership (Phase 2)

| Owner                | Paths                                                                                                                                                                                                                                                                            |
| -------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `contracts` (2a)     | `packages/contracts/**`; public API files of `packages/tenancy` and `packages/server-kit` (`src/index.ts`, `src/schema.ts`, type modules, Drizzle table files, minimal `runInTenantTx` + request context; everything else typed stubs that throw `new Error('not implemented')`) |
| `platform` (2b)      | `packages/tenancy/**`, `packages/server-kit/**` (public API stays compatible with 2a)                                                                                                                                                                                            |
| `inventory-api` (2b) | `apps/inventory-api/**`                                                                                                                                                                                                                                                          |
| `booking-api` (2b)   | `apps/booking-api/**`                                                                                                                                                                                                                                                            |
| `inventory-web` (2b) | `apps/inventory-web/**`                                                                                                                                                                                                                                                          |
| `booking-web` (2b)   | `apps/booking-web/**`                                                                                                                                                                                                                                                            |
| `infra` (2b)         | `infra/**`, `.github/**`, root `README.md` (skeleton)                                                                                                                                                                                                                            |
| lead only            | `BRIEF.md`, `docs/**`, `.claude/**`, root `package.json`, `pnpm-workspace.yaml`, `turbo.json`, `pnpm-lock.yaml`, `packages/config/**`; `packages/contracts` and `packages/ui` are frozen in 2b                                                                                   |
