import { AppConfig } from '../../src/shared/config/app-config.js';

/** A valid config for tests. It never reads the environment, so a developer's `.env` cannot leak in. */
export function testConfig(overrides: Partial<AppConfig> = {}): AppConfig {
  return new AppConfig({
    nodeEnv: 'test',
    port: 0,
    databaseUrl: 'postgresql://test:test@localhost:5432/test',
    jwt: {
      secret: 'test-only-Zk4Qp8Wm2Lx9Vc6Rt1Bn7Yh3Ud5Sg0J',
      issuer: 'bank-api',
      audience: 'bank-api-clients',
      accessTtlSeconds: 900,
    },
    refreshTtlSeconds: 604_800,
    corsOrigins: [],
    trustProxy: false,
    rateLimit: { limit: 100, ttlSeconds: 60, authLimit: 5 },
    logLevel: 'info',
    openApiEnabled: true,
    ...overrides,
  });
}
