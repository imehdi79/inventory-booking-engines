# ADR-003: Append-only stock ledger with a balance projection

**Status:** accepted

## Context

Stock must be auditable (who moved what, when, at what cost) and fast to read (available quantity per item and warehouse).

## Decision

- `stock_movements` is append-only: `app_rw` has INSERT and SELECT only, and a trigger rejects UPDATE and DELETE for every role. Corrections are new movements.
- `stock_balances` (item, warehouse) and `stock_lot_balances` (item, warehouse, lot) are projections updated in the **same transaction** as the movement.
- CHECK constraints guard the projection (`on_hand >= 0`, `reserved <= on_hand`).
- An integrity check rebuilds balances from the ledger and compares; it's both an endpoint and a test helper.

## Consequences

- Reads never sum the ledger; writes do slightly more work.
- The projection can't drift silently: INV-02 and the integrity screen prove it.
- Demo reset uses TRUNCATE (the trigger doesn't fire on it), never DELETE.
- Race-demo sandbox rows stay in the ledger until the nightly reset (A-17).
