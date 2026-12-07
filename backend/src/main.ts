import { NestFactory } from '@nestjs/core';
import { ConfigService } from '@nestjs/config';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule } from './app.module.js';
import { EnvValidationError, validateEnv } from './config/env.validation.js';
import { AppLogger } from './common/app-logger.js';
import { setupApp } from './setup-app.js';

async function bootstrap() {
  // INF-13: refuse bad configuration before any module connects to the DB/Redis or starts workers.
  // ConfigModule.forRoot ran at import of AppModule and has loaded .env into process.env.
  try {
    validateEnv(process.env);
  } catch (error) {
    if (error instanceof EnvValidationError) {
      console.error(error.message);
      process.exit(1);
    }
    throw error;
  }
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    bodyParser: false,
    // Redacting logger from the first line (OPS-01); JSON in production.
    logger: new AppLogger(),
  });
  setupApp(app);
  const config = app.get(ConfigService);
  app.enableShutdownHooks();
  await app.listen(config.get<number>('BACKEND_PORT') ?? 4000);
}
await bootstrap();
