/**
 * Runs `work` as one atomic unit: it commits when `work` returns and rolls back when it throws.
 *
 * - A nested `run` joins the outer unit instead of opening another, so a use case can call
 *   another use case without caring who started the transaction. There are no savepoints.
 * - A failed unit never reports success. Once a joined `run` rejects, the whole unit is
 *   rollback-only and the outer `run` rejects with that error, even if the outer code caught it.
 *   The same holds for a database error caught inside `work`: Postgres refuses every later
 *   statement in that transaction, so the unit fails instead of "committing" a silent rollback.
 * - Everything the work starts must be awaited before it returns. The outer `run` rejects while a
 *   nested `run` is still open, a nested `run` started after the unit settled is rejected, and so
 *   is any query still running on its transaction.
 */
export abstract class UnitOfWork {
  abstract run<T>(work: () => Promise<T>): Promise<T>;
}
