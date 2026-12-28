import { PostgreSqlContainer } from '@testcontainers/postgresql';
import { execFile } from 'node:child_process';
import process from 'node:process';
import { promisify } from 'node:util';
import type { TestProject } from 'vitest/node';

const run = promisify(execFile);

export const TEMPLATE_DATABASE = 'app_template';

declare module 'vitest' {
  interface ProvidedContext {
    /** Superuser URL of the shared container, on the `postgres` maintenance database. */
    postgresAdminUrl: string;
  }
}

/**
 * One container per `npm run test:e2e`. Migrations run once, on a template database; each test
 * file then clones it (see postgres.ts), so files run in parallel without sharing any state.
 * Vitest calls the returned function after the run, also when a test failed.
 */
export default async function setup(project: TestProject): Promise<() => Promise<void>> {
  const container = await new PostgreSqlContainer('postgres:18-alpine').start();
  try {
    const admin = new URL(container.getConnectionUri());
    admin.pathname = '/postgres';
    const template = new URL(admin);
    template.pathname = `/${TEMPLATE_DATABASE}`;

    const created = await container.exec([
      'createdb',
      '-U',
      container.getUsername(),
      TEMPLATE_DATABASE,
    ]);
    if (created.exitCode !== 0) {
      throw new Error(`createdb ${TEMPLATE_DATABASE} failed: ${created.output}`);
    }
    // DATABASE_URL is set explicitly: a developer's own value (or .env) must never win here.
    await run('npx', ['prisma', 'migrate', 'deploy'], {
      env: { ...process.env, DATABASE_URL: template.href, CHECKPOINT_DISABLE: '1' },
    });
    project.provide('postgresAdminUrl', admin.href);
  } catch (error) {
    await container.stop();
    throw error;
  }
  return async () => {
    await container.stop();
  };
}
