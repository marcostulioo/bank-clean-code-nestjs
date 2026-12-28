import { existsSync } from 'node:fs';
import { defineConfig, env } from 'prisma/config';

// Same rule as main.ts: real environment variables win over .env.
if (existsSync('.env')) process.loadEnvFile('.env');

// `env()` throws when the variable is missing, which would stop `prisma generate` on a fresh
// clone. Without a URL, generate still works and migrate fails with Prisma's own clear message.
function databaseUrl(): string | undefined {
  try {
    return env('DATABASE_URL');
  } catch {
    return undefined;
  }
}

const url = databaseUrl();

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: { path: 'prisma/migrations' },
  ...(url === undefined ? {} : { datasource: { url } }),
});
