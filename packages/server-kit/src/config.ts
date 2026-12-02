import { z } from 'zod';

/** The "both" rows of CONTRACT section 8. Apps extend it with their own variables. */
export const baseEnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535),
  DATABASE_URL: z.url(),
  DATABASE_URL_JOBS: z.url(),
  /** Only migrate, seed and reset read it. */
  DATABASE_URL_OWNER: z.url().optional(),
  JWT_SECRET: z.string().min(32),
  JWT_ISSUER: z.string().min(1),
  DEMO_MODE: z
    .enum(['true', 'false'])
    .default('false')
    .transform((v) => v === 'true'),
  CORS_ORIGINS: z
    .string()
    .default('http://localhost:5173,http://localhost:5174')
    .transform((v) =>
      v
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean),
    ),
  LOG_LEVEL: z.string().default('info'),
});
export type BaseEnv = z.infer<typeof baseEnvSchema>;

/** Nest DI token for the validated config object. */
export const APP_CONFIG: unique symbol = Symbol('APP_CONFIG');

/** Parses the env; bad config throws one Error listing every issue, so startup fails loudly. */
export function loadConfig<S extends z.ZodType>(
  schema: S,
  env: NodeJS.ProcessEnv = process.env,
): z.infer<S> {
  const result = schema.safeParse(env);
  if (!result.success) {
    const lines = result.error.issues.map((i) => `  ${i.path.join('.') || '(root)'}: ${i.message}`);
    throw new Error(`Invalid configuration:\n${lines.join('\n')}`);
  }
  return result.data;
}
