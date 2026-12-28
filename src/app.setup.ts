import { type NestNodeApplication, NodeAdapter } from '@nestjs/platform-node';
import { VersioningType } from '@nestjs/common';
import helmet from 'helmet';
import { Logger } from 'nestjs-pino';
import type { AppConfig } from './shared/config/app-config.js';
import { setupOpenApi } from './shared/http/openapi.js';
import { IDEMPOTENCY_REPLAYED_HEADER } from './shared/http/idempotency-key.decorator.js';
import { ProblemDetailsFilter } from './shared/http/problem-details.filter.js';
import { requestIdMiddleware } from './shared/http/request-id.js';
import { createValidationPipe } from './shared/http/zod-types.js';

export const BODY_LIMIT = '100kb';

// Shared by main.ts and the e2e tests so both run the same HTTP stack.
export function createHttpAdapter(config: AppConfig): NodeAdapter {
  const { trustProxy } = config;
  return new NodeAdapter({
    trustProxy: trustProxy === false ? false : [...trustProxy],
  });
}

export function configureApp(app: NestNodeApplication, config: AppConfig): void {
  app.useLogger(app.get(Logger));

  // Order matters: the request id first so that every rejection below carries it.
  app.use(requestIdMiddleware);
  app.use(helmet());
  app.enableCors({
    origin: [...config.corsOrigins],
    exposedHeaders: ['X-Request-Id', 'Retry-After', IDEMPOTENCY_REPLAYED_HEADER],
  });
  app.useBodyParser('json', { limit: BODY_LIMIT });

  app.useGlobalPipes(createValidationPipe());
  app.useGlobalFilters(new ProblemDetailsFilter(app.get(Logger)));
  app.enableVersioning({ type: VersioningType.URI, defaultVersion: '1' });
  app.enableShutdownHooks();
  setupOpenApi(app, config);
}
