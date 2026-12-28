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
