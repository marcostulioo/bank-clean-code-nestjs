import type { Provider } from '@nestjs/common';

/** An abstract class used as a DI token (a port), or a concrete class. */
type Token<T> = abstract new (...args: never[]) => T;

/** One token per constructor argument, in order: `[Repository, Clock]` for `(repo: Repository, clock: Clock)`. */
export type InjectionTokens<A extends unknown[]> = { [K in keyof A]: Token<A[K]> };

/**
 * Wires a use case, which stays a plain class with no Nest decorator and no `@Inject`.
 * The dependency tuple is checked against the constructor, so a wrong or misordered
 * dependency fails at compile time instead of at the first request.
 */
export function provideUseCase<A extends unknown[]>(
  useCase: new (...args: A) => unknown,
  deps: InjectionTokens<A>,
): Provider {
  return {
    provide: useCase,
    inject: [...deps],
    useFactory: (...args: A): unknown => new useCase(...args),
  };
}
