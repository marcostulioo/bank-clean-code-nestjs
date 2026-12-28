import type { EntryDirection, TransactionType } from '../../domain/transaction.js';

export interface StatementLine {
  readonly entryId: string;
  readonly transactionId: string;
  readonly type: TransactionType;
  readonly direction: EntryDirection;
  readonly amountCents: bigint;
  readonly balanceAfterCents: bigint;
  readonly counterpartyAccountId: string | null;
  readonly createdAt: Date;
}

export interface StatementRequest {
  readonly accountId: string;
  readonly limit: number;
  /** Only entries older than this position. `undefined` starts from the newest. */
  readonly before: bigint | undefined;
}

export interface StatementPage {
  readonly lines: readonly StatementLine[];
  /** The `before` of the next page, or `null` when this is the last one. */
  readonly nextBefore: bigint | null;
}

/** Reads the ledger, newest entry first. A query and not a repository: it returns rows to show. */
export abstract class StatementQuery {
  abstract page(request: StatementRequest): Promise<StatementPage>;
}
