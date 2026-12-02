-- Repeatable. RLS and grants for the shared tenancy tables (CONTRACT section 2.1).
ALTER TABLE organizations ENABLE ROW LEVEL SECURITY;
ALTER TABLE organizations FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON organizations;
CREATE POLICY tenant_isolation ON organizations FOR SELECT USING (id = app_current_org());

ALTER TABLE users ENABLE ROW LEVEL SECURITY;
ALTER TABLE users FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON users;
CREATE POLICY tenant_isolation ON users FOR SELECT USING (org_id = app_current_org());

ALTER TABLE role_assignments ENABLE ROW LEVEL SECURITY;
ALTER TABLE role_assignments FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON role_assignments;
CREATE POLICY tenant_isolation ON role_assignments FOR SELECT USING (org_id = app_current_org());

REVOKE ALL ON organizations, users, role_assignments FROM app_rw, app_jobs;
GRANT SELECT ON organizations, role_assignments TO app_rw;
-- Every column except password_hash: a star select as app_rw fails by design.
GRANT SELECT (id, org_id, email, name, demo_can, demo_cannot, created_at) ON users TO app_rw;
