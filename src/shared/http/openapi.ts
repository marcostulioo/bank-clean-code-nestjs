import type { NestNodeApplication } from '@nestjs/platform-node';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import type { AppConfig } from '../config/app-config.js';

/** Serves `/docs` and `/docs-json`. Off in production by default: it maps the whole API for an attacker. */
export function setupOpenApi(app: NestNodeApplication, config: AppConfig): void {
  if (!config.openApiEnabled) return;
  const document = SwaggerModule.createDocument(
    app,
    new DocumentBuilder().setTitle('Bank API').setVersion('2.0.0').addBearerAuth().build(),
  );
  SwaggerModule.setup('docs', app, document);
}
