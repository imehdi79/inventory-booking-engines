# ADR-009: Moving weighted-average cost instead of FIFO layers

**Status:** accepted

## Context

Inventory needs a valuation. The options are FIFO cost layers or a moving weighted average.

## Decision

- Moving weighted average, company-wide per item: on each receipt `avg = (qtyOnBooks × avg + qty × unitCost) / (qtyOnBooks + qty)`.
- Stored as `NUMERIC(18,6)` in minor units; rounded only when presented or posted.
- Issues, transfers and adjustments record the current average as their `unit_cost` in the ledger.
- Physical picking is still FEFO by lot: cost flow and physical flow are separate concerns.

## Consequences

- One number per item, easy to check by hand and in tests.
- Receipts must be serialised against other movements of the same item (the item lock in ADR-004), or the quantity in the formula can be stale.
- FIFO layers (required by some tax regimes) would need a cost-layer table consumed by issues; out of scope.
