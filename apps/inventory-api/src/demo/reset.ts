import pg from 'pg';
import { loadAppConfig } from '../config.js';
import { APP_TABLES } from '../db/schema.js';
import { seedDatabase } from '../db/seeder.js';

const config = loadAppConfig();
if (!config.DEMO_MODE) throw new Error('Refusing to reset: set DEMO_MODE=true');
if (!config.DATABASE_URL_OWNER) throw new Error('DATABASE_URL_OWNER is required');

// TRUNCATE does not fire the stock_movements immutability trigger (ADR-003); DELETE would.
const pool = new pg.Pool({ connectionString: config.DATABASE_URL_OWNER, max: 1 });
try {
  const tables = [
    ...APP_TABLES,
    'idempotency_keys',
    'outbox_deliveries',
    'outbox_events',
    'role_assignments',
    'users',
    'organizations',
  ];
  await pool.query(`TRUNCATE ${tables.join(', ')} RESTART IDENTITY CASCADE`);
} finally {
  await pool.end();
}
await seedDatabase({ ownerUrl: config.DATABASE_URL_OWNER, rwUrl: config.DATABASE_URL });
console.log('demo reset and re-seeded');
