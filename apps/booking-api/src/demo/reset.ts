import { createPool } from '@repo/server-kit';
import { seedDatabase } from '../seed/seed.js';

const ownerUrl = process.env.DATABASE_URL_OWNER;
const rwUrl = process.env.DATABASE_URL;
if (!ownerUrl || !rwUrl) throw new Error('DATABASE_URL_OWNER and DATABASE_URL are required');

// Wipes every business table (as app_owner), then seeds again with dates relative to today.
const pool = createPool(ownerUrl, { max: 1 });
try {
  await pool.query(
    `TRUNCATE booking_events, booking_nights, bookings, allotment_nights, contracts, rate_plan_nights, room_nights,
       rate_plans, room_types, properties, agency_settings, psp_charges, channel_inbox, idempotency_keys,
       outbox_deliveries, outbox_events, role_assignments, users, organizations CASCADE`,
  );
} finally {
  await pool.end();
}
await seedDatabase({ ownerUrl, rwUrl });
console.log('demo:reset: done');
