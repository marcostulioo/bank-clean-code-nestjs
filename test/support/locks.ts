import pg from 'pg';
import type { UnitOfWork } from '../../src/shared/application/unit-of-work.js';
import type { PrismaService } from '../../src/shared/database/prisma.service.js';
import type { TestDatabase } from './postgres.js';

export interface Gate {
  /** Pending until `open` is called. */
  readonly closed: Promise<void>;
  open: () => void;
}

/** Holds a unit of work still at a point the test chooses. */
export function gate(): Gate {
  let open!: () => void;
  const closed = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { closed, open };
}

/** Resolves once `count` statements of this database are blocked waiting for a lock. */
export async function untilWaiting(db: TestDatabase, count = 1): Promise<void> {
  for (let attempt = 0; attempt < 200; attempt += 1) {
    const rows = await db.query(
      `SELECT 1 FROM pg_stat_activity
       WHERE datname = current_database() AND wait_event_type = 'Lock'`,
    );
    if (rows.length >= count) return;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error(`Never saw ${String(count)} statements waiting for a lock`);
}

/**
 * Runs a statement that takes a lock, in a session of its own that the app's limits do not reach.
 * The function returned releases the lock.
 */
export async function holdLock(db: TestDatabase, statement: string): Promise<() => Promise<void>> {
  const client = new pg.Client({ connectionString: db.url });
  // A test that fails before it releases leaves this session to the drop of its database.
  client.on('error', () => undefined);
  await client.connect();
  await client.query('BEGIN');
  await client.query(statement);
  return () => client.end();
}

/** Locks one account row, as a movement on it does. */
export const holdAccount = (db: TestDatabase, id: string): Promise<() => Promise<void>> =>
  holdLock(db, `SELECT 1 FROM accounts WHERE id = '${id}' FOR UPDATE`);

/**
 * Holds every connection of the pool in a unit of work that waits, until `release`.
 * The connections are opened first, outside any unit, because a unit only waits a short time for
 * one and a slow machine would otherwise refuse it before it held anything. A unit refused anyway
 * fails this call at once instead of leaving it waiting on a gate that never opens.
 */
export async function occupyPool(
  uow: UnitOfWork,
  prisma: PrismaService,
  size = 10,
): Promise<{ release: () => Promise<void> }> {
  await Promise.all(
    Array.from(
      { length: size },
      () => prisma.client.$queryRaw`SELECT pg_sleep(0.2)::text AS slept`,
    ),
  );
  const holding = gate();
  const started = Array.from({ length: size }, gate);
  const units = started.map((unit) =>
    uow.run(async () => {
      unit.open();
      await holding.closed;
    }),
  );
  const release = async (): Promise<void> => {
    holding.open();
    await Promise.all(units);
  };
  await Promise.race([Promise.all(started.map(({ closed }) => closed)), Promise.all(units)]).catch(
    async (error: unknown) => {
      holding.open();
      await Promise.allSettled(units);
      throw error;
    },
  );
  return { release };
}
