# ADR-001: Modular monolith per system, shared packages for the platform

**Status:** accepted

## Context

Two systems (inventory, booking) share tenancy, permissions, errors, idempotency and the outbox. A reviewer has five minutes; the hard parts must be easy to find. Microservices would add network failure modes that prove nothing about the domain rules.

## Decision

- One NestJS app per system, each a modular monolith: one Nest module per bounded context (e.g. `stock`, `transfers`, `adjustments`; `ari`, `bookings`, `channel`).
- One Postgres database per app. No cross-app calls.
- Cross-cutting code lives in workspace packages: `@repo/contracts` (Zod schemas, error codes, permission names, endpoint registry), `@repo/server-kit` (errors, config, idempotency, outbox, health), `@repo/tenancy` (auth, RLS transactions, permissions, field policies), `@repo/ui`.
- Dependencies point one way: contracts ← server-kit ← tenancy ← apps; ui ← contracts.
- pnpm workspaces + Turborepo; packages compile to `dist/` with `tsc`, all ESM.

## Consequences

- The same contract types validate requests on the server and type calls in the browser.
- A bug in a shared package affects both apps; the TEN tests guard it.
- Splitting a context into a service later means replacing in-process calls with the outbox, which already exists.
