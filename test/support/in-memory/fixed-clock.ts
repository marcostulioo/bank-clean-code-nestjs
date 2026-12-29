import { Clock } from '../../../src/shared/application/clock.js';

/** A clock that only moves when the test says so. */
export class FixedClock extends Clock {
  constructor(private current = new Date('2026-01-01T12:00:00.000Z')) {
    super();
  }

  now(): Date {
    return new Date(this.current);
  }

  advanceSeconds(seconds: number): void {
    this.current = new Date(this.current.getTime() + seconds * 1000);
  }
}
