-- Repeatable. Login lookups run before a tenant is known, so they bypass RLS as SECURITY DEFINER (owner = app_owner).
CREATE OR REPLACE FUNCTION auth_find_user_by_email(p_email text)
RETURNS TABLE (id uuid, org_id uuid, org_kind text, org_name text, email text, name text, password_hash text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT u.id, u.org_id, o.kind, o.name, u.email, u.name, u.password_hash
  FROM users u JOIN organizations o ON o.id = u.org_id
  WHERE lower(u.email) = lower(p_email)
$$;

CREATE OR REPLACE FUNCTION auth_find_user_by_id(p_id uuid)
RETURNS TABLE (id uuid, org_id uuid, org_kind text, org_name text, email text, name text, password_hash text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT u.id, u.org_id, o.kind, o.name, u.email, u.name, u.password_hash
  FROM users u JOIN organizations o ON o.id = u.org_id
  WHERE u.id = p_id
$$;

CREATE OR REPLACE FUNCTION auth_user_roles(p_user_id uuid)
RETURNS TABLE (role text, scope_type text, scope_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT r.role, r.scope_type, r.scope_id FROM role_assignments r WHERE r.user_id = p_user_id
  ORDER BY r.role, r.scope_type NULLS FIRST, r.scope_id
$$;

CREATE OR REPLACE FUNCTION auth_list_demo_users()
RETURNS TABLE (id uuid, org_id uuid, org_kind text, org_name text, email text, name text, demo_can text, demo_cannot text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT u.id, u.org_id, o.kind, o.name, u.email, u.name, u.demo_can, u.demo_cannot
  FROM users u JOIN organizations o ON o.id = u.org_id
  WHERE u.demo_can IS NOT NULL
  ORDER BY o.name, u.email
$$;

REVOKE EXECUTE ON FUNCTION auth_find_user_by_email(text), auth_find_user_by_id(uuid),
  auth_user_roles(uuid), auth_list_demo_users() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION auth_find_user_by_email(text), auth_find_user_by_id(uuid),
  auth_user_roles(uuid), auth_list_demo_users() TO app_rw;
