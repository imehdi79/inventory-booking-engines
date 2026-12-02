-- Repeatable. Table grants for app_rw (requests) and app_jobs (sweeper, release job, relay).
REVOKE ALL ON properties, room_types, rate_plans, room_nights, rate_plan_nights, contracts, agency_settings,
  allotment_nights, bookings, booking_nights, booking_events, psp_charges, channel_inbox FROM app_rw, app_jobs;

GRANT SELECT, INSERT, UPDATE, DELETE ON properties, room_types, rate_plans, room_nights, rate_plan_nights,
  contracts, agency_settings, allotment_nights TO app_rw;
-- Bookings are never deleted: cancelled and expired rows stay as history.
GRANT SELECT, INSERT, UPDATE ON bookings, booking_nights TO app_rw;
GRANT SELECT, INSERT ON booking_events TO app_rw;
-- Simulated external systems (no RLS): the fake payment provider and the mock channel manager.
GRANT SELECT, INSERT ON psp_charges, channel_inbox TO app_rw;

GRANT SELECT, UPDATE ON bookings, room_nights, allotment_nights TO app_jobs;
GRANT SELECT ON booking_nights, contracts, properties, room_types TO app_jobs;
GRANT INSERT ON booking_events, outbox_events TO app_jobs;
