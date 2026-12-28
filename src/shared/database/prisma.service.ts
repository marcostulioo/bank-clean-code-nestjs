import { Inject, Injectable, type OnApplicationShutdown } from '@nestjs/common';
import { PrismaPg } from '@prisma/adapter-pg';
import { AsyncLocalStorage } from 'node:async_hooks';
import pg from 'pg';
import { Prisma, PrismaClient } from '../../generated/prisma/client.js';
import { AppConfig } from '../config/app-config.js';

/** What a repository may call: queries, raw SQL and nested models, but no `$transaction` or `$disconnect`. */
export type DatabaseClient = Prisma.TransactionClient;

export interface DatabaseLimits {
  /** How long a connection attempt may take; without it a host that drops packets blocks forever. */
  readonly connectionTimeoutMs: number;
  /** How long a transaction may wait for a free connection. */
  readonly transactionMaxWaitMs: number;
  /** Longest a transaction may stay open. */
  readonly transactionTimeoutMs: number;
  /** Server side: Postgres cancels a statement (a `FOR UPDATE` waiting on a lock) after this. */
  readonly statementTimeoutMs: number;
  /** Client side: covers a connection that went silent, where the server cannot answer. */
  readonly queryTimeoutMs: number;
}

// The statement limit sits below the transaction limit, and the client limit above the statement
// limit, so each layer reports its own failure before the next one gives up.
export const DEFAULT_DATABASE_LIMITS: DatabaseLimits = {
  connectionTimeoutMs: 10_000,
  transactionMaxWaitMs: 5_000,
  transactionTimeoutMs: 10_000,
  statementTimeoutMs: 9_000,
  queryTimeoutMs: 10_000,
};

/** Token so tests can shorten the limits instead of waiting them out. */
export const DATABASE_LIMITS = Symbol('DATABASE_LIMITS');

/** `@types/pg` declares the hook as returning nothing, but pg-pool awaits the promise. */
type PoolConfig = Omit<pg.PoolConfig, 'onConnect'> & {
  readonly onConnect: (client: pg.ClientBase) => Promise<void>;
};

/** The state of one unit of work, shared by every async continuation started inside it. */
interface Unit {
  readonly client: DatabaseClient;
  /** The first error thrown by a joined `run`: the unit may no longer commit. */
  failure?: { readonly error: unknown };
  settled: boolean;
  /** Joined runs that have not returned yet. */
  open: number;
}

/**
 * The only door to the database. Repositories read `client`, never a root client of their own:
 * inside `UnitOfWork.run` it is the transaction client, so their writes commit or roll back with
 * the unit. The unit travels through `AsyncLocalStorage`, which survives `await`, `Promise.all`
 * and timers started inside the work.
 *
 * A callback that a foreign timer, queue or library invokes later loses that context and sees the
 * root client. Wrap it with `AsyncResource.bind(callback)` where it is created to keep the unit.
 */
@Injectable()
export class PrismaService implements OnApplicationShutdown {
  private readonly pool: pg.Pool;
  private readonly root: PrismaClient;
  private readonly units = new AsyncLocalStorage<Unit>();

  constructor(
    config: AppConfig,
    @Inject(DATABASE_LIMITS) private readonly limits: DatabaseLimits,
  ) {
    const poolConfig: PoolConfig = {
      connectionString: config.databaseUrl,
      connectionTimeoutMillis: limits.connectionTimeoutMs,
      statement_timeout: limits.statementTimeoutMs,
      query_timeout: limits.queryTimeoutMs,
      // The Prisma adapter reads a `timestamptz` without its offset, so under any other zone the
      // instant comes back shifted. A statement and not the `options` startup parameter: `options`
      // in DATABASE_URL would replace that one. pg-pool waits for this hook before it hands out a
      // new connection, and when it fails it closes the connection and rejects the caller.
      onConnect: async (client) => {
        await client.query("SET TIME ZONE 'UTC'");
      },
    };
    this.pool = new pg.Pool(poolConfig);
    // An idle connection that dies emits `error`; with no listener that would crash the process.
    // The pool discards the dead client by itself.
    this.pool.on('error', () => undefined);
    // When the network stalls, a statement hits `query_timeout`, and so does the ROLLBACK after it.
    // Prisma's adapter then releases the connection without an error while Postgres still holds the
    // transaction open, and the next unit on that connection would commit the dead rows. A client
    // that is not idle at release is therefore closed: `end()` marks it ending synchronously, and
    // pg-pool checks that right after this event and drops it instead of handing it out again.
    // Normal use never trips this: COMMIT and ROLLBACK leave the status at 'I'.
    this.pool.on('release', (_error, client) => {
      if (client.getTransactionStatus() !== 'I') client.end().catch(() => undefined);
    });
    this.root = new PrismaClient({ adapter: new PrismaPg(this.pool) });
  }

  /** The transaction client inside `UnitOfWork.run`, the root client outside it. */
  get client(): DatabaseClient {
    return this.units.getStore()?.client ?? this.root;
  }

  /**
   * The transaction client, or an error outside `UnitOfWork.run`. Use it where the query only
   * means something inside the unit (`SELECT ... FOR UPDATE`): the root client would take the lock
   * and release it at once.
   */
  get transaction(): DatabaseClient {
    const unit = this.units.getStore();
    if (unit === undefined)
      throw new Error('This query needs a transaction: call it inside UnitOfWork.run');
    return unit.client;
  }

  /** Joins the unit already open in this async context, or opens one. */
  async inTransaction<T>(work: () => Promise<T>): Promise<T> {
    const joined = this.units.getStore();
    if (joined !== undefined) return this.join(joined, work);

    return this.root.$transaction(
      async (client) => {
        const unit: Unit = { client, settled: false, open: 0 };
        try {
          const result = await this.units.run(unit, work);
          if (unit.failure !== undefined) throw unit.failure.error;
          // A joined run nobody awaited could still write, or fail, after this commit.
          if (unit.open > 0)
            throw new Error('A nested run is still running: await it before the work returns');
          // From here no nested run may join: its rows would commit with this unit, or be lost.
          unit.settled = true;
          // After a database error the transaction is aborted and COMMIT silently rolls back.
          // This statement then fails (25P02), so the unit rejects instead of resolving.
          await client.$queryRaw`SELECT 1`;
          return result;
        } finally {
          unit.settled = true;
        }
      },
      {
        isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted,
        maxWait: this.limits.transactionMaxWaitMs,
        timeout: this.limits.transactionTimeoutMs,
      },
    );
  }

  private async join<T>(unit: Unit, work: () => Promise<T>): Promise<T> {
    if (unit.settled)
      throw new Error('The unit of work already finished: await its work before returning');
    unit.open += 1;
    try {
      return await work();
    } catch (error) {
      unit.failure ??= { error };
      throw error;
    } finally {
      unit.open -= 1;
    }
  }

  /**
   * Resolves when a trivial query succeeds; rejects on failure or after `timeoutMs`. It uses the
   * pool directly, not Prisma, so the driver error (ECONNREFUSED, ...) reaches the log intact.
   */
  async ping(timeoutMs: number): Promise<void> {
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => {
        reject(new Error(`Database did not answer within ${String(timeoutMs)} ms`));
      }, timeoutMs);
    });
    // Always attached: if the timeout wins, a late rejection of the query must not go unhandled.
    const query = this.pool.query('SELECT 1');
    query.catch(() => undefined);
    try {
      await Promise.race([query, timeout]);
    } finally {
      clearTimeout(timer);
    }
  }

  // After the HTTP server has stopped, so a request still inside a unit finishes first.
  // (`onModuleDestroy` runs before the server closes.)
  async onApplicationShutdown(): Promise<void> {
    await this.root.$disconnect();
    await this.pool.end();
  }
}
