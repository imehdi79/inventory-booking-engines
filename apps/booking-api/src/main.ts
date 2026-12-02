import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { bookingEndpoints } from '@repo/contracts';
import { buildOpenApiDocument, corsOptions, loadConfig, mountDocs } from '@repo/server-kit';
import { AppModule } from './app.module.js';
import { bookingEnvSchema } from './config.js';

/** Cloudflare Pages preview subdomains (CONTRACT section 8). */
const PREVIEW_ORIGINS = [
  /^https:\/\/[a-z0-9-]+\.(inventory-engine|booking-engine-xj6)\.pages\.dev$/,
];

async function bootstrap(): Promise<void> {
  const cfg = loadConfig(bookingEnvSchema);
  // rawBody: the mock channel verifies the HMAC over the exact bytes received.
  const app = await NestFactory.create<NestExpressApplication>(AppModule.register(cfg), {
    rawBody: true,
    bufferLogs: true,
  });
  app.enableCors(corsOptions(cfg.CORS_ORIGINS, PREVIEW_ORIGINS));
  app.enableShutdownHooks();
  mountDocs(
    app,
    buildOpenApiDocument(bookingEndpoints, { title: 'Booking Engine API', version: '1.0.0' }),
  );
  await app.listen(cfg.PORT);
}

bootstrap().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
