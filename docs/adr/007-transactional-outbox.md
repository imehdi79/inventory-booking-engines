# ADR-007: Transactional outbox with an at-least-once relay

**Status:** accepted

## Context

Booking and ARI changes must reach a channel manager. Calling it inside the request either loses events (the call fails after commit) or publishes changes that later roll back.

## Decision

- Every committed change inserts exactly one `outbox_events` row in the same transaction (BKG-07).
- A relay on the `app_jobs` pool claims a batch with `FOR UPDATE SKIP LOCKED`, POSTs each event (HMAC-signed) to the channel URL and logs every attempt in `outbox_deliveries`.
- Failures retry with exponential backoff and full jitter (1 s base, 5 min cap); after `OUTBOX_MAX_ATTEMPTS` the event is `dead`.
- Delivery is at least once; the receiver dedupes by event id (`channel_inbox` primary key).
- In demo mode the mock receiver fails ~20 % of requests so retries show up in the UI.

## Consequences

- No event without a commit, no commit without an event.
- Ordering is best-effort (by `seq`); consumers must not rely on strict order across aggregates.
- The relay base lives in server-kit; inventory doesn't use it (A-14).
