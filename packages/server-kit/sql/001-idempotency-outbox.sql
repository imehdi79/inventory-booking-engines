-- Repeatable. Needs app_current_org() from packages/tenancy/sql.
ALTER TABLE idempotency_keys ENABLE ROW LEVEL SECURITY;
ALTER TABLE idempotency_keys FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON idempotency_keys;
CREATE POLICY tenant_isolation ON idempotency_keys FOR ALL
  USING (org_id = app_current_org()) WITH CHECK (org_id = app_current_org());

ALTER TABLE outbox_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE outbox_events FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON outbox_events;
CREATE POLICY tenant_isolation ON outbox_events FOR ALL
  USING (org_id = app_current_org()) WITH CHECK (org_id = app_current_org());

ALTER TABLE outbox_deliveries ENABLE ROW LEVEL SECURITY;
ALTER TABLE outbox_deliveries FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON outbox_deliveries;
CREATE POLICY tenant_isolation ON outbox_deliveries FOR ALL
  USING (org_id = app_current_org()) WITH CHECK (org_id = app_current_org());

REVOKE ALL ON idempotency_keys, outbox_events, outbox_deliveries FROM app_rw, app_jobs;
GRANT SELECT, INSERT, UPDATE, DELETE ON idempotency_keys TO app_rw;
-- SELECT too: a DELETE ... WHERE expires_at < now() reads the column.
GRANT SELECT, DELETE ON idempotency_keys TO app_jobs;
GRANT SELECT, INSERT ON outbox_events TO app_rw;
GRANT SELECT, UPDATE ON outbox_events TO app_jobs;
GRANT SELECT ON outbox_deliveries TO app_rw;
GRANT SELECT, INSERT ON outbox_deliveries TO app_jobs;
