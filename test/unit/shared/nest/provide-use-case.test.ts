import { Module } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { describe, expect, it } from 'vitest';
import { provideUseCase } from '../../../../src/shared/nest/provide-use-case.js';

abstract class Clock {
  abstract now(): number;
}
abstract class Greeter {
  abstract greet(name: string): string;
}

class FixedClock extends Clock {
  now(): number {
    return 42;
  }
}
class PoliteGreeter extends Greeter {
  greet(name: string): string {
    return `Hello, ${name}`;
  }
}

class Welcome {
  constructor(
    private readonly clock: Clock,
    private readonly greeter: Greeter,
  ) {}

  execute(name: string): string {
    return `${this.greeter.greet(name)} at ${String(this.clock.now())}`;
  }
}

describe('provideUseCase', () => {
  it('builds a plain class from the providers named in the tuple, in order', async () => {
    @Module({
      providers: [
        { provide: Clock, useClass: FixedClock },
        { provide: Greeter, useClass: PoliteGreeter },
        provideUseCase(Welcome, [Clock, Greeter]),
      ],
    })
    class TestModule {}

    const moduleRef = await Test.createTestingModule({ imports: [TestModule] }).compile();

    expect(moduleRef.get(Welcome).execute('Ana')).toBe('Hello, Ana at 42');
  });

  it('rejects a misordered or wrong dependency tuple at compile time', () => {
    // @ts-expect-error the tuple must follow the constructor: (Clock, Greeter)
    const misordered = provideUseCase(Welcome, [Greeter, Clock]);
    // @ts-expect-error a dependency is missing
    const missing = provideUseCase(Welcome, [Clock]);

    expect([misordered, missing]).toHaveLength(2);
  });
});
