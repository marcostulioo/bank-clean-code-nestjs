import { NestFactory } from '@nestjs/core';
import type { NestNodeApplication } from '@nestjs/platform-node';
import { AppModule } from './app.module.js';
import { configureApp, createHttpAdapter } from './app.setup.js';

const app = await NestFactory.create<NestNodeApplication>(AppModule, createHttpAdapter(), {
  bufferLogs: true,
});
configureApp(app);
app.enableShutdownHooks();
await app.listen(3000);
