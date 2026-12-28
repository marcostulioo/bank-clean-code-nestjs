import { type NestNodeApplication, NodeAdapter } from '@nestjs/platform-node';

// Shared by main.ts and the e2e tests so both run the same HTTP stack.
export function createHttpAdapter(): NodeAdapter {
  return new NodeAdapter({ trustProxy: 'loopback' });
}

export function configureApp(app: NestNodeApplication): void {
  app.useBodyParser('json', { limit: '10kb' });
}
