# Architecture decision records

| #                                                  | Decision                                                         |
| -------------------------------------------------- | ---------------------------------------------------------------- |
| [001](001-modular-monolith-and-shared-packages.md) | Modular monolith per system, shared packages for the platform    |
| [002](002-rls-and-three-database-roles.md)         | Postgres RLS with three database roles                           |
| [003](003-ledger-and-projection.md)                | Append-only stock ledger with a balance projection               |
| [004](004-concurrency-and-lock-ordering.md)        | Row locks in a fixed order, READ COMMITTED, bounded retry        |
| [005](005-holds-with-ttl-and-sweeper.md)           | Booking holds with a TTL and a SKIP LOCKED sweeper               |
| [006](006-idempotency-semantics.md)                | Idempotency keys stored with the business transaction            |
| [007](007-transactional-outbox.md)                 | Transactional outbox with an at-least-once relay                 |
| [008](008-field-policies-in-app-layer.md)          | Field visibility in the application layer, not column privileges |
| [009](009-moving-average-vs-fifo.md)               | Moving weighted-average cost instead of FIFO layers              |
| [010](010-drizzle-vs-prisma.md)                    | Drizzle ORM instead of Prisma                                    |
| [011](011-bearer-tokens-vs-cookies.md)             | Bearer tokens in the demo instead of httpOnly cookies            |
