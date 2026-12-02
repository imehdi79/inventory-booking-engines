-- Repeatable. Row level security for the booking tables (CONTRACT 5.1). Every tenant table: ENABLE + FORCE.

-- contracts: both parties read; only the hotel writes. An agency never sees another agency's contract.
ALTER TABLE contracts ENABLE ROW LEVEL SECURITY;
ALTER TABLE contracts FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS contracts_select ON contracts;
CREATE POLICY contracts_select ON contracts FOR SELECT
  USING (org_id = app_current_org() OR agency_org_id = app_current_org());
DROP POLICY IF EXISTS contracts_write ON contracts;
CREATE POLICY contracts_write ON contracts FOR ALL
  USING (org_id = app_current_org()) WITH CHECK (org_id = app_current_org());

-- Hotel-owned reference data: the hotel group reads and writes; contracted agencies read.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['room_types', 'rate_plans', 'rate_plan_nights'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS %I ON %I', t || '_select', t);
    EXECUTE format('CREATE POLICY %I ON %I FOR SELECT USING (org_id = app_current_org() OR app_agency_has_property(property_id))', t || '_select', t);
    EXECUTE format('DROP POLICY IF EXISTS %I ON %I', t || '_write', t);
    EXECUTE format('CREATE POLICY %I ON %I FOR ALL USING (org_id = app_current_org()) WITH CHECK (org_id = app_current_org())', t || '_write', t);
  END LOOP;
END $$;

ALTER TABLE properties ENABLE ROW LEVEL SECURITY;
ALTER TABLE properties FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS properties_select ON properties;
CREATE POLICY properties_select ON properties FOR SELECT
  USING (org_id = app_current_org() OR app_agency_has_property(id));
DROP POLICY IF EXISTS properties_write ON properties;
CREATE POLICY properties_write ON properties FOR ALL
  USING (org_id = app_current_org()) WITH CHECK (org_id = app_current_org());

-- room_nights: agencies may UPDATE (they consume counters); room_nights_guard limits which columns.
ALTER TABLE room_nights ENABLE ROW LEVEL SECURITY;
ALTER TABLE room_nights FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS room_nights_select ON room_nights;
CREATE POLICY room_nights_select ON room_nights FOR SELECT
  USING (org_id = app_current_org() OR app_agency_has_property(property_id));
DROP POLICY IF EXISTS room_nights_insert ON room_nights;
CREATE POLICY room_nights_insert ON room_nights FOR INSERT WITH CHECK (org_id = app_current_org());
DROP POLICY IF EXISTS room_nights_update ON room_nights;
CREATE POLICY room_nights_update ON room_nights FOR UPDATE
  USING (org_id = app_current_org() OR app_agency_has_property(property_id))
  WITH CHECK (org_id = app_current_org() OR app_agency_has_property(property_id));
DROP POLICY IF EXISTS room_nights_delete ON room_nights;
CREATE POLICY room_nights_delete ON room_nights FOR DELETE USING (org_id = app_current_org());

-- allotment_nights: the hotel and the owning agency read and update (guard trigger: agency only sold/held).
ALTER TABLE allotment_nights ENABLE ROW LEVEL SECURITY;
ALTER TABLE allotment_nights FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS allotment_nights_select ON allotment_nights;
CREATE POLICY allotment_nights_select ON allotment_nights FOR SELECT
  USING (org_id = app_current_org() OR agency_org_id = app_current_org());
DROP POLICY IF EXISTS allotment_nights_insert ON allotment_nights;
CREATE POLICY allotment_nights_insert ON allotment_nights FOR INSERT WITH CHECK (org_id = app_current_org());
DROP POLICY IF EXISTS allotment_nights_update ON allotment_nights;
CREATE POLICY allotment_nights_update ON allotment_nights FOR UPDATE
  USING (org_id = app_current_org() OR agency_org_id = app_current_org())
  WITH CHECK (org_id = app_current_org() OR agency_org_id = app_current_org());
DROP POLICY IF EXISTS allotment_nights_delete ON allotment_nights;
CREATE POLICY allotment_nights_delete ON allotment_nights FOR DELETE USING (org_id = app_current_org());

ALTER TABLE agency_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE agency_settings FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON agency_settings;
CREATE POLICY tenant_isolation ON agency_settings FOR ALL
  USING (org_id = app_current_org()) WITH CHECK (org_id = app_current_org());

-- bookings: two-sided. INSERT is separate: an agency can only book properties it has a contract with.
ALTER TABLE bookings ENABLE ROW LEVEL SECURITY;
ALTER TABLE bookings FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS bookings_select ON bookings;
CREATE POLICY bookings_select ON bookings FOR SELECT
  USING (hotel_org_id = app_current_org() OR agency_org_id = app_current_org());
DROP POLICY IF EXISTS bookings_update ON bookings;
CREATE POLICY bookings_update ON bookings FOR UPDATE
  USING (hotel_org_id = app_current_org() OR agency_org_id = app_current_org())
  WITH CHECK (hotel_org_id = app_current_org() OR agency_org_id = app_current_org());
DROP POLICY IF EXISTS bookings_delete ON bookings;
CREATE POLICY bookings_delete ON bookings FOR DELETE
  USING (hotel_org_id = app_current_org() OR agency_org_id = app_current_org());
DROP POLICY IF EXISTS bookings_insert ON bookings;
-- The row must name a real contract: this property, its hotel group and this agency.
CREATE POLICY bookings_insert ON bookings FOR INSERT WITH CHECK (
  (hotel_org_id = app_current_org()
   OR (agency_org_id = app_current_org() AND app_agency_has_property(property_id)))
  AND EXISTS (SELECT 1 FROM contracts c WHERE c.property_id = bookings.property_id
              AND c.org_id = bookings.hotel_org_id AND c.agency_org_id = bookings.agency_org_id));

ALTER TABLE booking_nights ENABLE ROW LEVEL SECURITY;
ALTER TABLE booking_nights FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON booking_nights;
CREATE POLICY tenant_isolation ON booking_nights FOR ALL
  USING (hotel_org_id = app_current_org() OR agency_org_id = app_current_org())
  WITH CHECK (hotel_org_id = app_current_org() OR agency_org_id = app_current_org());

ALTER TABLE booking_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE booking_events FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS booking_events_select ON booking_events;
CREATE POLICY booking_events_select ON booking_events FOR SELECT
  USING (hotel_org_id = app_current_org() OR agency_org_id = app_current_org());
DROP POLICY IF EXISTS booking_events_insert ON booking_events;
-- An event must belong to a booking the caller can see, with the same two orgs.
CREATE POLICY booking_events_insert ON booking_events FOR INSERT
  WITH CHECK ((hotel_org_id = app_current_org() OR agency_org_id = app_current_org())
    AND EXISTS (SELECT 1 FROM bookings b WHERE b.id = booking_events.booking_id
                AND b.hotel_org_id = booking_events.hotel_org_id AND b.agency_org_id = booking_events.agency_org_id));

-- Outbox events belong to the property's hotel group (A-28). An agency session may insert one for a hotel it has a
-- contract with, but can never read it back (the SELECT policy stays org_id = app_current_org()).
DROP POLICY IF EXISTS outbox_insert_contracted_agency ON outbox_events;
CREATE POLICY outbox_insert_contracted_agency ON outbox_events FOR INSERT WITH CHECK (
  org_id = app_current_org()
  OR EXISTS (SELECT 1 FROM contracts c WHERE c.org_id = outbox_events.org_id AND c.agency_org_id = app_current_org()));

-- Each side of a contract sees the other's organization row (name only; the table has no other data).
DROP POLICY IF EXISTS organizations_contract_partner ON organizations;
CREATE POLICY organizations_contract_partner ON organizations FOR SELECT USING (
  EXISTS (SELECT 1 FROM contracts c
          WHERE (c.org_id = organizations.id AND c.agency_org_id = app_current_org())
             OR (c.agency_org_id = organizations.id AND c.org_id = app_current_org())));
