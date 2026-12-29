/** The current time as a port, so rules about expiry can be tested without waiting. */
export abstract class Clock {
  abstract now(): Date;
}
