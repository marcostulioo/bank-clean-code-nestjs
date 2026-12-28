import { InvalidEmailError } from './errors.js';

// RFC 5321 limits a path to 256 octets including the angle brackets.
const MAX_LENGTH = 254;
// Deliberately loose: only a message to the address proves it exists. \p{C} refuses control
// characters, among them NUL, which Postgres cannot store.
const SHAPE = /^[^\s@\p{C}]+@[^\s@\p{C}.]+(\.[^\s@\p{C}.]+)+$/u;

const normalise = (raw: string): string => raw.trim().toLowerCase();

/** An address in the one form used to store and compare it, so `Ana@x.com` and `ana@x.com` are one user. */
export class Email {
  private constructor(readonly value: string) {}

  static isValid(raw: string): boolean {
    const value = normalise(raw);
    return value.length <= MAX_LENGTH && SHAPE.test(value);
  }

  static parse(raw: string): Email {
    if (!Email.isValid(raw)) throw new InvalidEmailError();
    return new Email(normalise(raw));
  }
}
