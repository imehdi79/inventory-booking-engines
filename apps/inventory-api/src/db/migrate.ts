import { migrateDatabase } from './migrations.js';

const url = process.env.DATABASE_URL_OWNER;
if (!url) throw new Error('DATABASE_URL_OWNER is required');
await migrateDatabase(url);
console.log('migrations applied');
