import { seedDatabase } from '../seed/seed.js';

const ownerUrl = process.env.DATABASE_URL_OWNER;
const rwUrl = process.env.DATABASE_URL;
if (!ownerUrl || !rwUrl) throw new Error('DATABASE_URL_OWNER and DATABASE_URL are required');
await seedDatabase({ ownerUrl, rwUrl });
console.log('seed: done');
