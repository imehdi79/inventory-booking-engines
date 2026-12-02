# ADR-002: Postgres RLS with three database roles

**Status:** accepted

## Context

Tenant isolation enforced only by `WHERE org_id = ?` in application code fails open on the first forgotten clause. The database should refuse cross-tenant access even for raw SQL.

## Decision

- `app_owner` owns tables (BYPASSRLS); used only by migrations, seeds and demo reset.
- `app_rw` serves requests: NOSUPERUSER, NOBYPASSRLS, not owner; INSERT/SELECT only on append-only tables.
- `app_jobs` (BYPASSRLS, minimal grants) runs the sweeper, outbox relay and allotment release on a separate pool.
- Every tenant table has `ENABLE` + `FORCE ROW LEVEL SECURITY`; policies compare with `nullif(current_setting('app.org_id', true), '')::uuid`, so a missing tenant means zero rows.
- Each request runs in one transaction that sets `app.org_id` / `app.user_id` with `set_config(..., true)` (transaction-scoped, safe with a pool).
- Policies, grants, triggers and SECURITY DEFINER auth lookups (`SET search_path = public, pg_temp`) are hand-written, idempotent SQL applied after the Drizzle migrations.

## Consequences

- TEN-01/02 can prove isolation with `SELECT *` and no WHERE clause.
- Login needs SECURITY DEFINER functions, because RLS hides users before a tenant is known.
- Booking rows are visible to two orgs (hotel group and agency), which needs two-sided policies.
