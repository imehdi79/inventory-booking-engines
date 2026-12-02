-- Repeatable. Guard triggers and the append-only audit trail.

-- app_jobs and app_owner have no org (NULL): the sweeper, the release job and the seed pass through. The NULL check
-- comes first because `NULL <> org_id` is NULL, which would let any other session through by accident.
CREATE OR REPLACE FUNCTION room_nights_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF app_current_org() IS NULL THEN RETURN NEW; END IF;
  IF app_current_org() <> NEW.org_id THEN
    IF NEW.org_id <> OLD.org_id OR NEW.property_id <> OLD.property_id OR NEW.room_type_id <> OLD.room_type_id
       OR NEW.night <> OLD.night OR NEW.total <> OLD.total OR NEW.allotted <> OLD.allotted
       OR NEW.stop_sell <> OLD.stop_sell THEN
      RAISE EXCEPTION 'room_nights ARI columns are read-only for agencies' USING ERRCODE = '42501';
    END IF;
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS room_nights_guard ON room_nights;
CREATE TRIGGER room_nights_guard BEFORE UPDATE ON room_nights FOR EACH ROW EXECUTE FUNCTION room_nights_guard();

CREATE OR REPLACE FUNCTION allotment_nights_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF app_current_org() IS NULL THEN RETURN NEW; END IF;
  IF app_current_org() <> NEW.org_id THEN
    IF NEW.org_id <> OLD.org_id OR NEW.agency_org_id <> OLD.agency_org_id OR NEW.contract_id <> OLD.contract_id
       OR NEW.room_type_id <> OLD.room_type_id OR NEW.night <> OLD.night OR NEW.allotted <> OLD.allotted
       OR NEW.released_at IS DISTINCT FROM OLD.released_at THEN
      RAISE EXCEPTION 'allotment_nights may only change sold and held for agencies' USING ERRCODE = '42501';
    END IF;
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS allotment_nights_guard ON allotment_nights;
CREATE TRIGGER allotment_nights_guard BEFORE UPDATE ON allotment_nights FOR EACH ROW EXECUTE FUNCTION allotment_nights_guard();

CREATE OR REPLACE FUNCTION booking_events_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'booking_events is append-only' USING ERRCODE = '42501';
END $$;
DROP TRIGGER IF EXISTS booking_events_immutable ON booking_events;
CREATE TRIGGER booking_events_immutable BEFORE UPDATE OR DELETE ON booking_events
  FOR EACH ROW EXECUTE FUNCTION booking_events_immutable();
