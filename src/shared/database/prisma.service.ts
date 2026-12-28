import { Injectable, type OnModuleDestroy } from '@nestjs/common';
import { PrismaPg } from '@prisma/adapter-pg';
import { AsyncLocalStorage } from 'node:async_hooks';
import { AppConfig } from '../config/app-config.js';
import { Prisma, PrismaClient } from '../../generated/prisma/client.js';

/** What a repository may call: queries, raw SQL and nested models, but no `$transaction` or `$disconnect`. */
export type DatabaseClient = Prisma.TransactionClient;

// A pool without a connect timeout waits forever on a host that drops packets.
const CONNECTION_TIMEOUT_MS = 10_000;
const TRANSACTION_OPTIONS = {
  isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted,
  maxWait: 5_000,
  timeout: 10_000,
};

/**
 * The only door to the database. Repositories read `client`, never a root client of their own:
 * inside `UnitOfWork.run` it is the transaction client, so their writes commit or roll back with
 * the unit. The transaction travels through `AsyncLocalStorage`, which survives `await`,
 * `Promise.all` and timers started inside the work.
 */
@Injectable()
export class PrismaService implements OnModuleDestroy {
  private readonly root: PrismaClient;
  private readonly transaction = new AsyncLocalStorage<DatabaseClient>();

  constructor(config: AppConfig) {
    this.root = new PrismaClient({
      adapter: new PrismaPg({
        connectionString: config.databaseUrl,
        connectionTimeoutMillis: CONNECTION_TIMEOUT_MS,
      }),
    });
  }

  get client(): DatabaseClient {
    return this.transaction.getStore() ?? this.root;
  }

  /** Joins the transaction already open in this async context, or opens one. */
  inTransaction<T>(work: () => Promise<T>): Promise<T> {
    if (this.transaction.getStore() !== undefined) return work();
    return this.root.$transaction((tx) => this.transaction.run(tx, work), TRANSACTION_OPTIONS);
  }

  /** Resolves when a trivial query succeeds; rejects on failure or after `timeoutMs`. */
  async ping(timeoutMs: number): Promise<void> {
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => {
        reject(new Error(`Database did not answer within ${String(timeoutMs)} ms`));
      }, timeoutMs);
    });
    // Always attached: if the timeout wins, a late rejection of the query must not go unhandled.
    const query = this.root.$queryRaw`SELECT 1`;
    query.catch(() => undefined);
    try {
      await Promise.race([query, timeout]);
    } finally {
      clearTimeout(timer);
    }
  }

  async onModuleDestroy(): Promise<void> {
    await this.root.$disconnect();
  }
}
