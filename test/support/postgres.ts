import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { inject } from 'vitest';
import { TEMPLATE_DATABASE } from './postgres-global-setup.js';

export interface TestDatabase {
  /** Connection URL of this file's private database; pass it to `createTestApp({ databaseUrl })`. */
  readonly url: string;
  /** Runs SQL on its own connection, outside any app transaction. */
  query: (sql: string) => Promise<pg.QueryResultRow[]>;
  /** Drops the database even while connections are open. Safe to call twice. */
  drop: () => Promise<void>;
}

function withDatabase(adminUrl: string, name: string): string {
  const url = new URL(adminUrl);
  url.pathname = `/${name}`;
  return url.href;
}

async function onAdmin<T>(work: (client: pg.Client) => Promise<T>): Promise<T> {
  const client = new pg.Client({ connectionString: inject('postgresAdminUrl') });
  await client.connect();
  try {
    return await work(client);
  } finally {
    await client.end();
  }
}

/**
 * Clones the migrated template into a database only this test file uses. Breaking or dropping it
 * (the health test does) cannot disturb another file running in parallel on the same container.
 */
export async function createTestDatabase(): Promise<TestDatabase> {
  // A generated name, double-quoted below: it never comes from outside.
  const name = `t_${randomUUID().replaceAll('-', '')}`;
  await onAdmin((admin) =>
    admin.query(`CREATE DATABASE "${name}" TEMPLATE "${TEMPLATE_DATABASE}"`),
  );
  const url = withDatabase(inject('postgresAdminUrl'), name);

  return {
    url,
    async query(sql) {
      const client = new pg.Client({ connectionString: url });
      await client.connect();
      try {
        return (await client.query(sql)).rows as pg.QueryResultRow[];
      } finally {
        await client.end();
      }
    },
    drop: () =>
      onAdmin((admin) => admin.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`)).then(
        () => undefined,
      ),
  };
}
