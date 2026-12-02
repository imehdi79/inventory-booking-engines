-- Inventory app: RLS, grants and the ledger immutability trigger. Repeatable (idempotent), applied after the
-- tenancy and server-kit SQL, which define app_current_org().

DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'company_settings', 'warehouses', 'items', 'reorder_points', 'lots', 'stock_balances',
    'stock_lot_balances', 'stock_movements', 'reservations', 'transfers', 'transfer_lots', 'adjustments'
  ] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS tenant_isolation ON %I', t);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON %I FOR ALL USING (org_id = app_current_org()) WITH CHECK (org_id = app_current_org())',
      t);
    EXECUTE format('REVOKE ALL ON %I FROM app_rw', t);
  END LOOP;

  -- Everything is read/write for the app, except the three tables below.
  FOREACH t IN ARRAY ARRAY[
    'warehouses', 'items', 'reorder_points', 'lots', 'stock_balances', 'stock_lot_balances',
    'reservations', 'transfers', 'transfer_lots', 'adjustments'
  ] LOOP
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON %I TO app_rw', t);
  END LOOP;
END $$;

GRANT SELECT ON company_settings TO app_rw;
GRANT SELECT, INSERT ON stock_movements TO app_rw;

CREATE OR REPLACE FUNCTION stock_movements_immutable() RETURNS trigger
  LANGUAGE plpgsql
  AS $$
BEGIN
  RAISE EXCEPTION 'stock_movements is append-only' USING ERRCODE = 'P0001';
END;
$$;

DROP TRIGGER IF EXISTS stock_movements_immutable ON stock_movements;
CREATE TRIGGER stock_movements_immutable
  BEFORE UPDATE OR DELETE ON stock_movements
  FOR EACH ROW EXECUTE FUNCTION stock_movements_immutable();
