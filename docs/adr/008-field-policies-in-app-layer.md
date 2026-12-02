# ADR-008: Field visibility in the application layer, not Postgres column privileges

**Status:** accepted

## Context

Clerks must never see costs; hotels must never see agency sell prices or margins. Postgres can restrict columns per database role, but every request runs as the same role (`app_rw`).

## Decision

- A field-policy registry per resource lists restricted keys and the app roles allowed to see them.
- A response serializer deletes keys the caller can't see (never nulls them), walking arrays, pages and nested resources.
- A write-policy registry rejects bodies containing fields the caller can't write (403 `FIELD_NOT_WRITABLE`).
- Rows stay protected by RLS; fields by the serializer.

## Why not column privileges

- They'd need one database role per app role, switched with `SET ROLE` on pooled connections: more grants to keep in sync.
- Visibility depends on business roles from the JWT, including two orgs reading the same booking row; Postgres doesn't know those roles.
- `SELECT *` would fail instead of omitting fields, so every query would need per-role column lists.

## Consequences

- One code path to test (TEN-04, INV-10 and BKG-11 assert on response keys).
- An endpoint that forgot `@Serialize` would leak, so every authenticated route must declare one (`@Serialize(null)` when nothing is restricted) or the app refuses to start.
