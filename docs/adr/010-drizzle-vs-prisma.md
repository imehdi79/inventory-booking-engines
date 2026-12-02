# ADR-010: Drizzle ORM instead of Prisma

**Status:** accepted

## Context

The core of this repo is SQL: RLS, row locks, conditional updates, `SKIP LOCKED`, triggers and transaction-scoped settings on a `pg` pool.

## Decision

Drizzle ORM on `pg`, with drizzle-kit migrations for the schema and hand-written SQL for policies, grants and triggers.

## Why

- Drizzle is a thin, typed SQL builder: `FOR UPDATE`, `SKIP LOCKED`, `RETURNING` and raw `sql` fragments are first-class.
- Transactions are plain `pg` transactions on our own pool, so `set_config(..., true)` per transaction just works.
- No separate query engine or generated client; tests use the same pool code against Testcontainers.
- With Prisma, most of the interesting queries would be `$queryRaw` inside interactive transactions, and its connection handling makes per-transaction tenant settings harder to reason about.

## Consequences

- No relation loading magic; joins are written out, which is what reviewers want to read anyway.
- We don't use Drizzle's relational query API, so the transaction type stays schema-agnostic.
