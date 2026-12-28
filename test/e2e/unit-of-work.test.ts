import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  TemporarilyUnavailableError,
  UnitOfWork,
} from '../../src/shared/application/unit-of-work.js';
import {
  DATABASE_LIMITS,
  DEFAULT_DATABASE_LIMITS,
  PrismaService,
} from '../../src/shared/database/prisma.service.js';
import { type TestApp, createTestApp } from '../support/create-test-app.js';
import { holdLock, occupyPool } from '../support/locks.js';
import { type TestDatabase, createTestDatabase } from '../support/postgres.js';
import { startTcpProxy } from '../support/tcp-proxy.js';

const pause = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

describe('unit of work', () => {
  let db: TestDatabase;
  let testApp: TestApp;
  let uow: UnitOfWork;
  let prisma: PrismaService;

  beforeAll(async () => {
    db = await createTestDatabase();
    // The table belongs to this test: the boilerplate has no business model yet.
    await db.query('CREATE TABLE note (id serial PRIMARY KEY, label text NOT NULL)');
    testApp = await createTestApp({ databaseUrl: db.url });
    uow = testApp.app.get(UnitOfWork);
    prisma = testApp.app.get(PrismaService);
  });

  afterAll(async () => {
    await testApp.close();
    await db.drop();
  });

  const insert = (label: string): Promise<number> =>
    prisma.client.$executeRaw`INSERT INTO note (label) VALUES (${label})`;
  const labels = async (): Promise<string[]> =>
    (await db.query('SELECT label FROM note ORDER BY label')).map((row) => row['label'] as string);
  const clear = (): Promise<unknown> => db.query('TRUNCATE note');

  describe('outcome', () => {
    it('persists what a run wrote when it returns', async () => {
      await clear();
      const result = await uow.run(async () => {
        await insert('kept-a');
        await insert('kept-b');
        return 'done';
      });

      expect(result).toBe('done');
      expect(await labels()).toEqual(['kept-a', 'kept-b']);
    });

    it('rolls back everything and rethrows the same error when the work throws', async () => {
      await clear();
      const failure = new Error('boom');

      await expect(
        uow.run(async () => {
          await insert('lost-a');
          await insert('lost-b');
          throw failure;
        }),
      ).rejects.toBe(failure);

      expect(await labels()).toEqual([]);
    });

    it('rolls back the outer work when a nested run throws', async () => {
      await clear();

      await expect(
        uow.run(async () => {
          await insert('outer');
          await uow.run(async () => {
            await insert('inner');
            throw new Error('inner failed');
          });
        }),
      ).rejects.toThrow('inner failed');

      expect(await labels()).toEqual([]);
    });

    it('commits nested work together with the outer work', async () => {
      await clear();
      await uow.run(async () => {
        await insert('outer');
        await uow.run(() => insert('inner'));
      });
      expect(await labels()).toEqual(['inner', 'outer']);
    });

    it('rolls back when the database itself rejects a statement', async () => {
      await clear();

      await expect(
        uow.run(async () => {
          await insert('lost');
          await prisma.client.$executeRaw`INSERT INTO note (label) VALUES (${null})`;
        }),
      ).rejects.toThrow();

      expect(await labels()).toEqual([]);
    });
    it('rejects when a database error was caught inside the work', async () => {
      await clear();

      // After the failed statement Postgres refuses everything until ROLLBACK: a COMMIT would be
      // a silent rollback, so the unit must not report success.
      await expect(
        uow.run(async () => {
          await insert('money');
          await prisma.client.$executeRaw`INSERT INTO note (label) VALUES (${null})`.catch(
            () => undefined,
          );
          return 'ok';
        }),
      ).rejects.toThrow();

      expect(await labels()).toEqual([]);
    });

    it('rejects the outer run when a nested run failed, even if the outer code caught it', async () => {
      await clear();
      const failure = new Error('inner failed');

      await expect(
        uow.run(async () => {
          await insert('outer');
          await uow
            .run(async () => {
              await insert('inner-partial');
              throw failure;
            })
            .catch(() => undefined);
          return 'ok';
        }),
      ).rejects.toBe(failure);

      expect(await labels()).toEqual([]);
    });

    it('returns a rejected promise, not a synchronous throw, when the work throws at once', async () => {
      let top: Promise<unknown> | undefined;
      expect(() => {
        top = uow.run(() => {
          throw new Error('sync top');
        });
      }).not.toThrow();
      await expect(top).rejects.toThrow('sync top');

      await expect(
        uow.run(async () => {
          let nested: Promise<unknown> | undefined;
          expect(() => {
            nested = uow.run(() => {
              throw new Error('sync nested');
            });
          }).not.toThrow();
          await expect(nested).rejects.toThrow('sync nested');
        }),
      ).rejects.toThrow('sync nested');
    });

    it('refuses a nested run started after its unit settled', async () => {
      await clear();
      let late: Promise<unknown> = Promise.resolve();
      await uow.run(async () => {
        await insert('a');
        // Started inside the run, so it still sees the unit, but fires after it is over.
        late = new Promise((resolve) => {
          setTimeout(() => {
            resolve(uow.run(() => insert('too-late')));
          }, 100);
        });
      });

      await expect(late).rejects.toThrow(/already (finished|settled)/);
      expect(await labels()).toEqual(['a']);
    });

    it('rejects the outer run when a nested run is still open as the work returns', async () => {
      await clear();
      let inner: Promise<unknown> = Promise.resolve();

      await expect(
        uow.run(async () => {
          await insert('outer');
          let started: () => void = () => undefined;
          const insertedInner = new Promise<void>((resolve) => {
            started = resolve;
          });
          // Not awaited: it would fail after the outer unit committed, leaving its rows behind.
          inner = uow.run(async () => {
            await insert('inner-partial');
            started();
            await pause(100);
            throw new Error('inner failed late');
          });
          inner.catch(() => undefined);
          await insertedInner;
        }),
      ).rejects.toThrow(/still running/);

      await expect(inner).rejects.toThrow('inner failed late');
      expect(await labels()).toEqual([]);
    });

    it('refuses a nested run that starts while the unit is being committed', async () => {
      await clear();
      let late: Promise<unknown> = Promise.resolve();

      const result = await uow.run(async () => {
        await insert('outer');
        // Fires after the work returned, while the last statement of the unit is on the wire.
        setImmediate(() => {
          late = uow.run(() => insert('late-nested'));
          late.catch(() => undefined);
        });
        return 'done';
      });

      expect(result).toBe('done');
      await expect(late).rejects.toThrow(/already finished/);
      expect(await labels()).toEqual(['outer']);
    });

    it('rejects a write that is still running after the run settled', async () => {
      await clear();
      let late: Promise<unknown> = Promise.resolve();
      await uow.run(async () => {
        await insert('a');
        late = pause(100).then(() => insert('late'));
        late.catch(() => undefined);
      });

      await expect(late).rejects.toThrow();
      expect(await labels()).toEqual(['a']);
    });
  });

  // A repository that silently used the root client inside a transaction would write outside it:
  // a failed transfer would keep half of its money movement.
  describe('client', () => {
    it('is the root client outside a run and again after it', async () => {
      const root = prisma.client;
      let inside: unknown;
      await uow.run(() => {
        inside = prisma.client;
        return Promise.resolve();
      });

      expect(inside).not.toBe(root);
      expect(prisma.client).toBe(root);
    });

    it('is the same transaction client after awaits and timers', async () => {
      await uow.run(async () => {
        const tx = prisma.client;
        await Promise.resolve();
        expect(prisma.client).toBe(tx);
        await pause(20);
        expect(prisma.client).toBe(tx);
        await new Promise<void>((resolve) => {
          setImmediate(() => {
            expect(prisma.client).toBe(tx);
            resolve();
          });
        });
      });
    });

    it('is the same transaction client in every branch of Promise.all', async () => {
      await clear();
      const seen = new Set<unknown>();

      await expect(
        uow.run(async () => {
          const tx = prisma.client;
          // The branches interleave, but their queries do not overlap: pg deprecates issuing a
          // second query on a connection that is still busy, and a transaction has one connection.
          await Promise.all(
            ['p1', 'p2', 'p3'].map(async (label, index) => {
              await pause(10 + index * 100);
              seen.add(prisma.client);
              await insert(label);
            }),
          );
          expect(seen).toEqual(new Set([tx]));
          throw new Error('abort');
        }),
      ).rejects.toThrow('abort');

      // The writes went through the transaction client, so the rollback took them back.
      expect(await labels()).toEqual([]);
    });

    it('is the outer transaction client inside a nested run', async () => {
      await uow.run(async () => {
        const outer = prisma.client;
        await uow.run(async () => {
          await pause(5);
          expect(prisma.client).toBe(outer);
        });
        expect(prisma.client).toBe(outer);
      });
    });

    it('is a different transaction for each of two concurrent runs', async () => {
      await clear();
      let releaseA: () => void = () => undefined;
      const aInserted = new Promise<void>((resolve) => {
        releaseA = resolve;
      });
      let clientA: unknown;
      let clientB: unknown;
      let aRowSeenByB = -1;
      const b = uow.run(async () => {
        await aInserted;
        clientB = prisma.client;
        // A has written 'a-row' but not committed: a separate transaction must not see it.
        const rows = await prisma.client.$queryRaw<{ n: bigint }[]>`SELECT count(*) AS n FROM note`;
        aRowSeenByB = Number(rows[0]?.n);
        await insert('b-row');
        throw new Error('b fails');
      });
      const a = uow.run(async () => {
        clientA = prisma.client;
        await insert('a-row');
        releaseA();
        await pause(50);
        expect(prisma.client).toBe(clientA);
      });

      await expect(b).rejects.toThrow('b fails');
      await a;

      expect(clientA).not.toBe(clientB);
      expect(aRowSeenByB).toBe(0);
      // B's failure rolled back only B.
      expect(await labels()).toEqual(['a-row']);
    });

    it('does not leak into code that runs after a failed run', async () => {
      const root = prisma.client;
      await expect(uow.run(() => Promise.reject(new Error('x')))).rejects.toThrow('x');
      expect(prisma.client).toBe(root);
    });
    it('exposes the transaction client through `transaction` and refuses outside a run', async () => {
      expect(() => prisma.transaction).toThrow(/UnitOfWork\.run/);
      await uow.run(() => {
        expect(prisma.transaction).toBe(prisma.client);
        return Promise.resolve();
      });
      expect(() => prisma.transaction).toThrow(/UnitOfWork\.run/);
    });
  });
});

describe('unit of work limits', () => {
  let db: TestDatabase;
  let testApp: TestApp;
  let uow: UnitOfWork;
  let prisma: PrismaService;

  beforeAll(async () => {
    db = await createTestDatabase();
    await db.query('CREATE TABLE note (id serial PRIMARY KEY, label text NOT NULL)');
    testApp = await createTestApp(
      { databaseUrl: db.url },
      {
        overrides: [
          {
            token: DATABASE_LIMITS,
            value: {
              ...DEFAULT_DATABASE_LIMITS,
              transactionMaxWaitMs: 500,
              transactionTimeoutMs: 1_000,
              statementTimeoutMs: 500,
              queryTimeoutMs: 1_500,
            },
          },
        ],
      },
    );
    uow = testApp.app.get(UnitOfWork);
    prisma = testApp.app.get(PrismaService);
  });

  afterAll(async () => {
    await testApp.close();
    await db.drop();
  });

  const insert = (label: string): Promise<number> =>
    prisma.client.$executeRaw`INSERT INTO note (label) VALUES (${label})`;
  const labels = async (): Promise<string[]> =>
    (await db.query('SELECT label FROM note ORDER BY label')).map((row) => row['label'] as string);

  it('rolls back a run that outlives the transaction timeout', async () => {
    await db.query('TRUNCATE note');

    await expect(
      uow.run(async () => {
        await insert('before');
        await pause(1_500);
        await insert('after');
      }),
      // Prisma uses this code for the wait for a connection too, which is a different failure.
    ).rejects.toMatchObject({ code: 'P2028' });

    expect(await labels()).toEqual([]);
  });

  it('cuts a statement that waits on another session lock', async () => {
    await db.query("TRUNCATE note; INSERT INTO note (label) VALUES ('locked')");
    const holder = db.query("BEGIN; UPDATE note SET label = 'locked'; SELECT pg_sleep(3); COMMIT");
    await pause(300);
    const started = performance.now();

    await expect(
      uow.run(async () => {
        await prisma.transaction.$queryRaw`SELECT id FROM note FOR UPDATE`;
      }),
    ).rejects.toThrow();

    expect(performance.now() - started).toBeLessThan(2_000);
    await holder;
  });

  // What the caller may do next depends on it: nothing was written, so the work can run again.
  describe('gives up with TemporarilyUnavailableError and the cause', () => {
    it('when a raw statement or a query of the ORM waits too long for a lock', async () => {
      const release = await holdLock(db, 'LOCK TABLE users IN ACCESS EXCLUSIVE MODE');
      const errors = await Promise.all([
        uow.run(() => prisma.client.$queryRaw`SELECT 1 FROM users`).catch((e: unknown) => e),
        uow.run(() => prisma.client.user.findMany()).catch((e: unknown) => e),
        // Nested, it is still translated once.
        uow.run(() => uow.run(() => prisma.client.user.findMany())).catch((e: unknown) => e),
      ]);
      await release();

      for (const error of errors) {
        expect(error).toBeInstanceOf(TemporarilyUnavailableError);
        expect(error).toMatchObject({
          cause: { message: expect.stringContaining('57014') as string },
        });
      }
    });

    it('when no connection is free in time', async () => {
      const pool = await occupyPool(uow, prisma);
      let ran = false;

      const late = uow.run(() => {
        ran = true;
        return Promise.resolve();
      });
      await expect(late).rejects.toBeInstanceOf(TemporarilyUnavailableError);
      await expect(late).rejects.toMatchObject({ cause: { code: 'P2028' } });
      expect(ran).toBe(false);
      await pool.release();
    });
  });

  it('does not call a COMMIT that failed temporary, whatever its code', async () => {
    // The deferred trigger runs inside COMMIT, so the statement that fails is the COMMIT itself.
    await db.query(`
      CREATE FUNCTION fail_commit() RETURNS trigger LANGUAGE plpgsql AS
        $$ BEGIN RAISE EXCEPTION 'cut in COMMIT' USING ERRCODE = '57014'; END $$;
      CREATE CONSTRAINT TRIGGER fail_commit AFTER INSERT ON note
        DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION fail_commit()`);
    const failed = uow.run(() => insert('uncertain'));
    await expect(failed).rejects.toThrow('cut in COMMIT');
    await expect(failed).rejects.not.toBeInstanceOf(TemporarilyUnavailableError);
    await db.query('DROP TRIGGER fail_commit ON note; DROP FUNCTION fail_commit()');
  });

  it('rolls back when the connection is killed during the work', async () => {
    await db.query('TRUNCATE note');

    await expect(
      uow.run(async () => {
        await insert('before');
        await db.query(
          'SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = current_database() AND pid <> pg_backend_pid()',
        );
        await pause(200);
        await insert('after');
      }),
    ).rejects.toThrow();

    expect(await labels()).toEqual([]);
  });
});

// A connection that dies emits `error` on its own. Without a listener that ends the process, so
// vitest would report it as an unhandled error and fail this file.
describe('unit of work when Postgres closes connections by itself', () => {
  let db: TestDatabase;
  let testApp: TestApp;
  let uow: UnitOfWork;
  let prisma: PrismaService;

  // Default limits: the pool needs ten new connections within the wait for one, and a slow
  // machine can take longer than the short wait the limits group above sets.
  beforeAll(async () => {
    db = await createTestDatabase();
    testApp = await createTestApp({ databaseUrl: db.url });
    uow = testApp.app.get(UnitOfWork);
    prisma = testApp.app.get(PrismaService);
  });

  afterAll(async () => {
    await testApp.close();
    await db.drop();
  });

  const POOL_SIZE = 10;
  const useWholePool = (work: () => Promise<unknown>): Promise<unknown> =>
    Promise.all(Array.from({ length: POOL_SIZE }, () => uow.run(work)));
  const pid = async (): Promise<number> => {
    const rows = await prisma.client.$queryRaw<{ pid: number }[]>`
      SELECT pg_backend_pid() AS pid, pg_sleep(0.1)::text`;
    return rows[0]?.pid ?? 0;
  };
  const kill = (): Promise<unknown> =>
    db.query(
      'SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = current_database() AND pid <> pg_backend_pid()',
    );

  it('drops the idle ones and opens new ones', async () => {
    const before = new Set<number>();
    await useWholePool(async () => before.add(await pid()));
    expect(before.size).toBe(POOL_SIZE);

    await kill();
    await pause(200);

    const after = new Set<number>();
    await useWholePool(async () => after.add(await pid()));
    expect(after.size).toBe(POOL_SIZE);
    expect([...after].filter((id) => before.has(id))).toEqual([]);
  });

  it('drops the ones that units were using, idle in their transaction', async () => {
    const before = new Set<number>();
    const outcomes = Promise.allSettled(
      Array.from({ length: POOL_SIZE }, () =>
        uow.run(async () => {
          before.add(await pid());
          // Still working when the connections are killed, so each one dies inside its transaction.
          await pause(1_500);
          await pid();
        }),
      ),
    );
    await pause(400);
    await kill();
    expect((await outcomes).map(({ status }) => status)).toEqual(Array(POOL_SIZE).fill('rejected'));

    const after = new Set<number>();
    await useWholePool(async () => after.add(await pid()));
    expect(after.size).toBe(POOL_SIZE);
    expect([...after].filter((id) => before.has(id))).toEqual([]);
  });
});

describe('unit of work on a connection that stalls in the middle of a transaction', () => {
  let db: TestDatabase;
  let proxy: Awaited<ReturnType<typeof startTcpProxy>>;
  let testApp: TestApp;
  let uow: UnitOfWork;
  let prisma: PrismaService;

  beforeAll(async () => {
    db = await createTestDatabase();
    await db.query('CREATE TABLE note (id serial PRIMARY KEY, label text NOT NULL)');
    proxy = await startTcpProxy(db.url);
    testApp = await createTestApp(
      { databaseUrl: proxy.url },
      {
        overrides: [
          {
            token: DATABASE_LIMITS,
            value: {
              ...DEFAULT_DATABASE_LIMITS,
              transactionTimeoutMs: 5_000,
              statementTimeoutMs: 400,
              queryTimeoutMs: 600,
            },
          },
        ],
      },
    );
    uow = testApp.app.get(UnitOfWork);
    prisma = testApp.app.get(PrismaService);
  });

  afterAll(async () => {
    proxy.release();
    await testApp.close();
    await proxy.close();
    await db.drop();
  });

  it('never lets a later unit commit the rows of a unit that was reported as failed', async () => {
    const insert = (label: string): Promise<number> =>
      prisma.client.$executeRaw`INSERT INTO note (label) VALUES (${label})`;
    const labels = async (): Promise<string[]> =>
      (await db.query('SELECT label FROM note ORDER BY id')).map((row) => row['label'] as string);
    await insert('warm');

    // The network stalls (bytes delayed, not lost): the statement times out, and so does the
    // ROLLBACK that follows. The connection then still has the transaction open.
    const failed = uow.run(async () => {
      await insert('dead-money');
      proxy.hold();
      await insert('dead-money-2');
    });
    await expect(failed).rejects.toThrow();
    await pause(1_500);
    proxy.release();
    await pause(300);

    const stuck = await db.query(
      "SELECT 1 FROM pg_stat_activity WHERE datname = current_database() AND state LIKE 'idle in transaction%'",
    );
    expect(stuck).toEqual([]);

    await uow.run(() => insert('next'));

    // Visible at once from another connection, and the failed unit left nothing behind.
    expect(await labels()).toEqual(['warm', 'next']);
  }, 30_000);
});
