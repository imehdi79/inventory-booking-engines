# ADR-004: Row locks in a fixed order, READ COMMITTED, bounded retry

**Status:** accepted

## Context

Concurrent issues and holds compete for the last units or rooms. We need "exactly K succeed" without deadlocks and without SERIALIZABLE retry storms.

## Decision

- READ COMMITTED plus explicit `SELECT … FOR UPDATE` and conditional updates (`… WHERE on_hand - reserved >= $q`).
- One global lock order per app:
  - Inventory: document row → `items` row → `stock_balances` by warehouse → `stock_lot_balances` by (expiry, lot id).
  - Booking: `bookings` row → `room_nights` by (room type, night) → `allotment_nights` by (contract, room type, night).
- Batch jobs (sweeper, allotment release) lock the union of the batch's rows per table in one ordered query, never booking by booking, which would break the global order. The release job also takes a transaction-scoped advisory lock, so a second instance skips the run instead of queueing.
- Every transaction retries up to 3 times on `40001`/`40P01`, then returns 503 `CONCURRENCY_CONFLICT`.
- Concurrency tests use separate pooled connections, never `Promise.all` on one connection.

## Consequences

- Locking the item row first serialises movements of one item; it also keeps the moving average exact (A-06).
- Multi-night holds lock all nights before checking, so they're all or nothing.
- Throughput per hot item is one transaction at a time; the k6 numbers show the real figure.
