import { existsSync } from 'node:fs';
import { NestFactory } from '@nestjs/core';
import type { NestNodeApplication } from '@nestjs/platform-node';
import { AppModule } from './app.module.js';
import { configureApp, createHttpAdapter } from './app.setup.js';
import { loadAppConfig } from './shared/config/env.schema.js';

// Real environment variables win over .env, so a deployment never needs the file.
if (existsSync('.env')) process.loadEnvFile('.env');

const config = loadAppConfig();
const app = await NestFactory.create<NestNodeApplication>(
  AppModule.register(config),
  createHttpAdapter(config),
  { bufferLogs: true },
);
configureApp(app, config);
await app.listen(config.port);
