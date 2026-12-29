import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import {
  DEFAULT_DATABASE_LIMITS,
  type DatabaseLimits,
  PrismaService,
} from '../../src/shared/database/prisma.service.js';
import { type TestDatabase, createTestDatabase } from '../support/postgres.js';
import { type TcpProxy, startTcpProxy } from '../support/tcp-proxy.js';
import { testConfig } from '../support/test-config.js';

const POOL_SIZE = 10;

// The Prisma adapter drops the offset of a `timestamptz`, so a session in any other zone shifts
// every instant the app reads. `DATABASE_URL` belongs to whoever deploys, so its `options` must
// neither win over UTC nor be thrown away.
describe('the time zone of a pooled connection', () => {
  let db: TestDatabase;
  let proxy: TcpProxy;
  let prisma: PrismaService | undefined;

  const withOptions = (url: string, options: string): string => {
    const parsed = new URL(url);
    parsed.searchParams.set('options', options);
    return parsed.href;
  };
  const connect = (databaseUrl: string, limits: Partial<DatabaseLimits> = {}): PrismaService => {
    prisma = new PrismaService(testConfig({ databaseUrl }), {
      ...DEFAULT_DATABASE_LIMITS,
      ...limits,
    });
    return prisma;
  };
  const show = async (service: PrismaService, setting: string): Promise<string | undefined> => {
    const rows = await service.client.$queryRaw<{ value: string }[]>`
      SELECT current_setting(${setting}) AS value`;
    return rows[0]?.value;
  };

  beforeAll(async () => {
    db = await createTestDatabase();
    const [row] = await db.query('SELECT current_database() AS name');
    await db.query(`ALTER DATABASE "${String(row?.['name'])}" SET timezone = 'America/Sao_Paulo'`);
    proxy = await startTcpProxy(db.url);
  });

  afterEach(async () => {
    await prisma?.onApplicationShutdown();
    prisma = undefined;
  });

  afterAll(async () => {
    await proxy.close();
    await db.drop();
  });

  it('is UTC when the URL carries options of its own, which still apply', async () => {
    const service = connect(withOptions(db.url, '-c work_mem=5MB'));

    expect(await show(service, 'timezone')).toBe('UTC');
    expect(await show(service, 'work_mem')).toBe('5MB');
  });

  it('is UTC even when the options of the URL ask for another zone', async () => {
    const service = connect(withOptions(db.url, '-c timezone=Asia/Tokyo'));
    expect(await show(service, 'timezone')).toBe('UTC');
  });

  it('is UTC on every connection of the pool, not only on the first', async () => {
    const service = connect(withOptions(db.url, '-c work_mem=5MB'));
    let arrived = 0;
    let release!: () => void;
    const everyoneArrived = new Promise<void>((resolve) => {
      release = resolve;
    });

    // Each unit keeps its connection until all of them have one, so the pool has to open ten.
    const zones = await Promise.all(
      Array.from({ length: POOL_SIZE }, () =>
        service.inTransaction(async () => {
          const [row] = await service.transaction.$queryRaw<{ pid: number; zone: string }[]>`
            SELECT pg_backend_pid() AS pid, current_setting('timezone') AS zone`;
          arrived += 1;
          if (arrived === POOL_SIZE) release();
          await everyoneArrived;
          return row;
        }),
      ),
    );

    expect(new Set(zones.map((row) => row?.pid)).size).toBe(POOL_SIZE);
    expect(new Set(zones.map((row) => row?.zone))).toEqual(new Set(['UTC']));
  });

  it('never hands out a connection whose zone could not be set', async () => {
    const service = connect(proxy.url, { queryTimeoutMs: 500 });
    const lost = proxy.loseNext('statement', "SET TIME ZONE 'UTC'");

    // The caller gets the error instead of a connection in the wrong zone.
    await expect(service.ping(5_000)).rejects.toThrow('Query read timeout');
    expect(lost()).toBe(true);
    // The broken connection left the pool: the next caller gets a new one.
    expect(await show(service, 'timezone')).toBe('UTC');
  });
});
