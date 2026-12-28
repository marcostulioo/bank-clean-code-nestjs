import { UnitOfWork } from '../../../src/shared/application/unit-of-work.js';

/** A store that can be put back as it was: `snapshot` returns the function that restores it. */
export interface Restorable {
  snapshot: () => () => void;
}

/** Rolls the given stores back when the work throws, so a use case cannot rely on a lost write. */
export class InMemoryUnitOfWork extends UnitOfWork {
  constructor(private readonly stores: readonly Restorable[]) {
    super();
  }

  async run<T>(work: () => Promise<T>): Promise<T> {
    const restores = this.stores.map((store) => store.snapshot());
    try {
      return await work();
    } catch (error) {
      for (const restore of restores) restore();
      throw error;
    }
  }
}
