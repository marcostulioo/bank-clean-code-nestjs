/**
 * Runs `work` as one atomic unit: it commits when `work` returns and rolls back when it throws.
 * A nested `run` joins the outer unit instead of opening another, so a use case can call another
 * use case without caring who started the transaction.
 */
export abstract class UnitOfWork {
  abstract run<T>(work: () => Promise<T>): Promise<T>;
}
