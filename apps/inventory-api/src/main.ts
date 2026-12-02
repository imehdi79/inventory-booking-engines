import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { inventoryEndpoints } from '@repo/contracts';
import { buildOpenApiDocument, corsOptions, mountDocs } from '@repo/server-kit';
import { Logger } from 'nestjs-pino';
import { AppModule } from './app.module.js';
import { loadAppConfig } from './config.js';

async function bootstrap(): Promise<void> {
  const config = loadAppConfig();
  const app = await NestFactory.create(AppModule.register(config), { bufferLogs: true });
  app.useLogger(app.get(Logger));
  app.enableCors(
    corsOptions(config.CORS_ORIGINS, [
      /^https:\/\/[a-z0-9-]+\.(inventory-engine|booking-engine-xj6)\.pages\.dev$/,
    ]),
  );
  mountDocs(
    app,
    buildOpenApiDocument(inventoryEndpoints, { title: 'Inventory Engine API', version: '1.0.0' }),
  );
  app.enableShutdownHooks();
  await app.listen(config.PORT);
}

bootstrap().catch((err: unknown) => {
  console.error(err);
  process.exit(1);
});
