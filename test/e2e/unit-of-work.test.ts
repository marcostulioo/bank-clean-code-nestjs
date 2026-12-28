import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { UnitOfWork } from '../../src/shared/application/unit-of-work.js';
import { PrismaService } from '../../src/shared/database/prisma.service.js';
import { type TestApp, createTestApp } from '../support/create-test-app.js';
import { type TestDatabase, createTestDatabase } from '../support/postgres.js';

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
  });
});
