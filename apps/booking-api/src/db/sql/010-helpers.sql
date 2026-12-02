-- Repeatable. Needs app_current_org() from packages/tenancy/sql.
-- SECURITY INVOKER: contracts' own policy applies and does not reference the tables that call this, so no recursion.
CREATE OR REPLACE FUNCTION app_agency_has_property(p_property uuid) RETURNS boolean
LANGUAGE sql STABLE AS $$
  SELECT EXISTS (SELECT 1 FROM contracts c WHERE c.property_id = p_property AND c.agency_org_id = app_current_org())
$$;
