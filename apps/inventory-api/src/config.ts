import { baseEnvSchema, loadConfig } from '@repo/server-kit';
import { z } from 'zod';

export const envSchema = baseEnvSchema.extend({
  PORT: z.coerce.number().int().min(1).max(65535).default(4101),
  JWT_ISSUER: z.string().min(1).default('inventory-api'),
});
export type AppConfig = z.infer<typeof envSchema>;

export const loadAppConfig = (env: NodeJS.ProcessEnv = process.env): AppConfig =>
  loadConfig(envSchema, env);
