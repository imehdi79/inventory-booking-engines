# booking-api: Hotel Booking Engine (CRS)

NestJS + PostgreSQL service for a hotel group selling rooms to travel agencies: ARI (availability, rates, inventory), contracts with allotments, and a hold, confirm, cancel booking engine. It is an open-source reference implementation. Every number below comes from a test in this app; commands to reproduce are listed.

## The problem

Several agencies compete for the same rooms, some from a reserved allotment and some from free sale. A booking must take all nights of a stay or none, must not oversell under concurrency, must not be charged twice when a payment call times out, and must show each role only the money fields it may see (the hotel never sees an agency sell price or margin).

## Domain

```mermaid
erDiagram
  ORGANIZATION ||--o{ PROPERTY : "hotel group owns"
  PROPERTY ||--o{ ROOM_TYPE : has
  PROPERTY ||--o{ RATE_PLAN : has
  ROOM_TYPE ||--o{ ROOM_NIGHT : "total, allotted, free_sold, free_held, stop_sell"
  RATE_PLAN ||--o{ RATE_PLAN_NIGHT : "price, min_los, cta, ctd (base plans only)"
  PROPERTY ||--o{ CONTRACT : "hotel x agency"
  CONTRACT ||--o{ ALLOTMENT_NIGHT : "allotted, sold, held"
  CONTRACT ||--o{ BOOKING : "sold under"
  BOOKING ||--o{ BOOKING_NIGHT : "source allotment or free"
  BOOKING ||--o{ BOOKING_EVENT : "append-only audit"
  BOOKING ||--o| PSP_CHARGE : "fake provider, by booking id"
  BOOKING ||--o{ OUTBOX_EVENT : "owned by the hotel group"
```

State machine: `held` to `confirmed` or `cancelled` or `expired`; `confirmed` to `cancelled`. It is a registry (`BOOKING_TRANSITIONS`), not a switch.

Pricing: NONREF is derived from BAR by rule (-1000 bps). Net = price minus the contract discount, sell = net plus the agency markup, margin = sell minus net, all in integer minor units with `applyBps`.

## Invariants

| ID       | Rule                                                                                                                    | Enforced by                                                                                                    | Test                                                         |
| -------- | ----------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------ |
| BKG-01   | sold + held <= total; allotment usage <= allotment; free usage <= free capacity; counters equal the sum of the bookings | CHECK constraints, locked evaluation, `max(allotmentLeft, freeLeft)` (never the sum) shared by search and hold | `test/bkg-01-capacity.test.ts`                               |
| BKG-02   | N concurrent holds for the last K rooms: exactly K succeed; multi-night holds are all or nothing                        | lock order `bookings` then `room_nights` then `allotment_nights`, one transaction per hold                     | `test/bkg-02-concurrent-holds.test.ts`                       |
| BKG-03   | An agency never consumes another agency allotment                                                                       | allotment rows keyed by contract, RLS on `allotment_nights`                                                    | `test/bkg-03-allotment-isolation.test.ts`                    |
| BKG-04   | Expired holds release inventory; an expired hold cannot be confirmed                                                    | sweeper (SKIP LOCKED), confirm checks expiry under the booking lock                                            | `test/bkg-04-hold-expiry.test.ts`                            |
| BKG-05   | Retrying confirm, also after `tok_timeout`: one charge, one confirmation                                                | idempotency keys, provider idempotent by booking id                                                            | `test/bkg-05-confirm-idempotent.test.ts`, `test/e2e.test.ts` |
| BKG-06   | Only legal transitions; every change has an audit event                                                                 | transition registry, event in the same transaction, append-only trigger                                        | `test/bkg-06-state-machine.test.ts`                          |
| BKG-07   | One outbox event per committed change; at-least-once delivery, receiver dedupes                                         | outbox in the same transaction, relay with lease and backoff, `channel_inbox` primary key                      | `test/bkg-07-outbox.test.ts`                                 |
| BKG-08   | MIN_LOS, CTA, CTD, STOP_SELL enforced                                                                                   | `evaluateRestrictions` on search and hold                                                                      | `test/bkg-08-restrictions.test.ts`                           |
| BKG-09   | Penalty follows the plan at the property local date                                                                     | policy registry, `localDate(timeZone, now)`                                                                    | `test/bkg-09-cancellation-penalty.test.ts`                   |
| BKG-10   | Hotel group sees bookings at its properties; an agency only its own                                                     | two-sided RLS                                                                                                  | `test/bkg-10-booking-isolation.test.ts`                      |
| BKG-11   | Field visibility per role                                                                                               | field-policy serializer                                                                                        | `test/bkg-11-field-visibility.test.ts`, `test/e2e.test.ts`   |
| (guards) | Agencies change only usage counters, never ARI; jobs pass the guards                                                    | `room_nights_guard`, `allotment_nights_guard`                                                                  | `test/guard-triggers.test.ts`                                |

Unit tests of the pure rules (pricing, restrictions, rooms left, source selection, cancellation, transitions, allotment release) are in `src/domain/domain.test.ts`.

## Hold, then confirm with a `tok_timeout` retry

```mermaid
sequenceDiagram
  participant UI as Client
  participant API as booking-api
  participant DB as Postgres
  participant PSP as Fake provider (own pool)
  UI->>API: POST /bookings (Idempotency-Key A)
  API->>DB: lock nights in order, check all, held += rooms, insert booking + event + outbox
  API-->>UI: 201 held (expires in 10 min)
  UI->>API: POST /bookings/:id/confirm tok_timeout (Idempotency-Key B)
  API->>DB: lock booking, check hold not expired
  API->>PSP: charge(bookingId)
  PSP->>PSP: record charge, then time out
  API->>DB: ROLLBACK, key B released
  API-->>UI: 504 PAYMENT_TIMEOUT
  UI->>API: POST /bookings/:id/confirm (same Key B)
  API->>DB: lock booking
  API->>PSP: charge(bookingId)
  PSP-->>API: existing charge returned, no second charge
  API->>DB: held to sold, status confirmed, event, outbox, store response (same tx)
  API-->>UI: 200 confirmed (charged once)
```

Known gap (A-27): if a `tok_timeout` charge was recorded and the hold expires before the client retries, the retry gets `HOLD_EXPIRED` and the charge would need a void or refund. The fake provider has none; a real integration would add a `confirming` state or a reconciliation job (ADR-005).

## Background jobs

All run on the `app_jobs` pool (`@nestjs/schedule` intervals, skipped when still running; `JOBS_ENABLED=false` turns them off and tests call `runOnce()`):

- Sweeper: expires holds, locks the union of the batch nights in one ordered query.
- Allotment release: releases due nights and reconciles released nights whose usage dropped. It is the only writer of `allotted` after release.
- Outbox relay: HMAC-signed POSTs to `CHANNEL_WEBHOOK_URL`, no transaction open during the call.

## API

Swagger UI at `/docs` (OpenAPI JSON at `/docs/openapi.json`), generated from `@repo/contracts`. Local: http://localhost:4102/docs. Errors are RFC 9457 problem+json, listed in `docs/errors.md`.

## Run and reproduce

```
pnpm --filter @repo/booking-api test        # needs Docker (Testcontainers, postgres:17-alpine)
pnpm --filter @repo/booking-api db:migrate  # as app_owner
DEMO_MODE=true pnpm --filter @repo/booking-api db:seed
DEMO_MODE=true pnpm --filter @repo/booking-api demo:reset
```

Demo users (password `demo-pass-2026`, only with `DEMO_MODE=true`): hana, rafael, fiona at `larkspur.example`; maya, alex at `bluefin.example`; theo at `wanderlark.example`; olga at `corvid.example`.

## k6 results

Scenario: 100 holds for the last 3 suite rooms on one night.

Measured on 2026-12-02 against the local stack (both APIs on one Windows 11 dev machine, Postgres 17 in Docker) with `node infra/k6/run.mjs booking` (grafana/k6 2.4.0), 100 concurrent requests, each with its own `Idempotency-Key`:

| Succeeded | Expected | Rejected (409) | Unexpected | p95 latency |
| --------- | -------- | -------------- | ---------- | ----------- |
| 3         | 3        | 97             | 0          | 728 ms      |

Latency depends on the machine; the counts are the invariant.

## Trade-offs and next steps

- Confirm holds the booking row lock across the (fast, in-process) provider call (A-11). A real provider needs a `confirming` state.
- Availability is computed per request from the counters; there is no cache.
- Allotment release is a job, so a night can stay unreleased up to `ALLOTMENT_RELEASE_INTERVAL_MS` (A-16).
- Next: void/refund reconciliation for orphaned charges, per-property scoped roles, rate-plan restrictions of their own for derived plans.
