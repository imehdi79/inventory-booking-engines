import { baseEnvSchema } from '@repo/server-kit';
import { z } from 'zod';

const bool = z.enum(['true', 'false']).transform((v) => v === 'true');

/** CONTRACT section 8, booking rows. `JOBS_ENABLED=false` turns the intervals off (tests call `runOnce()`). */
export const bookingEnvSchema = baseEnvSchema.extend({
  PORT: z.coerce.number().int().min(1).max(65535).default(4102),
  JWT_ISSUER: z.string().min(1).default('booking-api'),
  HOLD_TTL_SECONDS: z.coerce.number().int().positive().default(600),
  SWEEPER_INTERVAL_MS: z.coerce.number().int().positive().default(30_000),
  ALLOTMENT_RELEASE_INTERVAL_MS: z.coerce.number().int().positive().default(60_000),
  OUTBOX_RELAY_INTERVAL_MS: z.coerce.number().int().positive().default(2000),
  OUTBOX_BATCH_SIZE: z.coerce.number().int().positive().default(20),
  OUTBOX_MAX_ATTEMPTS: z.coerce.number().int().positive().default(8),
  CHANNEL_WEBHOOK_URL: z.url().default('http://localhost:4102/mock-channel/inbox'),
  CHANNEL_WEBHOOK_SECRET: z.string().min(16),
  MOCK_CHANNEL_FAILURE_RATE: z.coerce.number().min(0).max(1).default(0.2),
  PAYMENT_TIMEOUT_MS: z.coerce.number().int().positive().default(3000),
  JOBS_ENABLED: bool.default(true),
});
export type BookingConfig = z.infer<typeof bookingEnvSchema>;
