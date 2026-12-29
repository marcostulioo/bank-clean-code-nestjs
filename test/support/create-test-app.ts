import type { ModuleMetadata } from '@nestjs/common';
import type { NestNodeApplication } from '@nestjs/platform-node';
import { Test } from '@nestjs/testing';
import { Writable } from 'node:stream';
import { AppModule } from '../../src/app.module.js';
import { configureApp, createHttpAdapter } from '../../src/app.setup.js';
import type { AppConfig } from '../../src/shared/config/app-config.js';
import { LOG_DESTINATION } from '../../src/shared/logging/logging.module.js';
import { testConfig } from './test-config.js';

export interface TestApp {
  app: NestNodeApplication;
  /** Every log line written so far, one JSON document per entry. */
  logLines: () => string[];
  close: () => Promise<void>;
}

// nestjs-pino builds one process-wide pino instance on first use and ignores the destination
// of later apps. So the destination is created once and writes to whichever app is current;
// tests in a file run one after another, so "current" is unambiguous.
let currentLines: string[] = [];
const sink = new Writable({
  write(chunk: Buffer, _encoding, done) {
    currentLines.push(...chunk.toString().split('\n').filter(Boolean));
    done();
  },
});

/**
 * Boots the real app with a test config. Each call is a separate instance (own rate-limit
 * counters), so one test's requests never count against another's.
 */
export async function createTestApp(
  overrides: Partial<AppConfig> = {},
  extra: Pick<ModuleMetadata, 'imports' | 'controllers'> & {
    /** Replaces a provider, for example `{ token: DATABASE_LIMITS, value: shortLimits }`. */
    overrides?: readonly { token: symbol; value: unknown }[];
  } = {},
): Promise<TestApp> {
  const config = testConfig(overrides);
  const lines: string[] = [];
  currentLines = lines;

  let builder = Test.createTestingModule({
    imports: [AppModule.register(config), ...(extra.imports ?? [])],
    controllers: extra.controllers ?? [],
  })
    .overrideProvider(LOG_DESTINATION)
    .useValue(sink);
  for (const { token, value } of extra.overrides ?? []) {
    builder = builder.overrideProvider(token).useValue(value);
  }
  const moduleRef = await builder.compile();

  const app = moduleRef.createNestApplication<NestNodeApplication>(createHttpAdapter(config), {
    bufferLogs: true,
  });
  configureApp(app, config);
  await app.init();
  return {
    app,
    logLines: () => [...lines],
    close: () => app.close(),
  };
}
