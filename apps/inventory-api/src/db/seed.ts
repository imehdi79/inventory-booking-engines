import { loadAppConfig } from '../config.js';
import { seedDatabase } from './seeder.js';

const config = loadAppConfig();
// A-21: the seed users share one published password, so seeding only runs with DEMO_MODE=true.
if (!config.DEMO_MODE) throw new Error('Refusing to seed: set DEMO_MODE=true (A-21)');
if (!config.DATABASE_URL_OWNER) throw new Error('DATABASE_URL_OWNER is required');

const seeded = await seedDatabase({
  ownerUrl: config.DATABASE_URL_OWNER,
  rwUrl: config.DATABASE_URL,
});
console.log(seeded ? 'seeded' : 'already seeded; run demo:reset to start over');
