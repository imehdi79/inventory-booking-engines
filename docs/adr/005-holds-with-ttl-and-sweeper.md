# ADR-005: Booking holds with a TTL and a SKIP LOCKED sweeper

**Status:** accepted

## Context

A guest needs time to pay without the room being sold twice, and abandoned carts must give rooms back.

## Decision

- A hold increments `held` for every night atomically and stores `hold_expires_at` (TTL from `HOLD_TTL_SECONDS`, default 10 min).
- Confirm locks the booking and rejects it if `hold_expires_at <= now()` (409 `HOLD_EXPIRED`), even before the sweeper runs.
- A sweeper on the `app_jobs` pool runs every 30 s: it claims expired holds with `FOR UPDATE SKIP LOCKED`, locks all their nights in one ordered query (ADR-004), releases them and marks the bookings `expired`, with an audit event and an outbox event.
- Confirm keeps the booking row lock during the (fake, in-process) payment call, so the sweeper can't expire a hold mid-payment (A-11).

## Consequences

- Several API instances can run the sweeper safely; each claims different rows.
- Inventory can stay "held" up to ~30 s past expiry, but confirm still refuses it, so correctness doesn't depend on the sweeper's timing.
- With a real provider, the lock across the call would become a `confirming` state plus reconciliation.
