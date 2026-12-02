# ADR-006: Idempotency keys stored with the business transaction

**Status:** accepted

## Context

Clients retry after timeouts. A retried POST must not create a second movement or a second charge (INV-08, BKG-05).

## Decision

- Every state-changing POST requires `Idempotency-Key`; keys are stored per (org, key) with a hash of method, concrete path (with ids), user and canonical body; they expire after 24 h.
- Claim: insert `in_progress` with a lock token in a short committed transaction. Duplicates see: same hash + completed → replay; different hash → 422 `IDEMPOTENCY_KEY_REUSED`; still running → 409 `REQUEST_IN_PROGRESS`.
- Complete: the stored response is written **in the same transaction** as the business change, conditioned on the lock token, so the effect and the record commit together or not at all.
- 4xx outcomes are stored; 5xx and `VALIDATION_FAILED` outcomes delete the key so a retry (or a corrected body) re-executes.
- A stale `in_progress` row (lock older than 60 s) can be taken over; the lock token stops the original from also completing.

## Consequences

- After `tok_timeout` (504) the retry re-runs confirm; the provider is idempotent by booking id, so there's one charge.
- The field serializer runs inside the idempotency interceptor, so the stored body is the field-filtered response, and the hash includes the user, so a replay never leaks another role's fields.
