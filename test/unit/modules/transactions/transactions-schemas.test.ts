import { describe, expect, it } from 'vitest';
import {
  amountBodySchema,
  encodeCursor,
  statementQuerySchema,
  transferBodySchema,
} from '../../../../src/modules/transactions/http/transactions.schemas.js';

const encode = (text: string): string => Buffer.from(text).toString('base64url');

describe('amountInCents', () => {
  it.each([1, 100, 1_000_000_000])('accepts %s', (amountInCents) => {
    expect(amountBodySchema.parse({ amountInCents })).toEqual({ amountInCents });
  });

  it.each([10.5, '100', 0, -1, 1e21, 1_000_000_001, null, true, undefined, [1], NaN, Infinity])(
    'refuses %s',
    (amountInCents) => {
      expect(amountBodySchema.safeParse({ amountInCents }).success).toBe(false);
    },
  );

  it('refuses an unknown field', () => {
    expect(amountBodySchema.safeParse({ amountInCents: 1, fee: 0 }).success).toBe(false);
  });
});

describe('destinationAccountId', () => {
  it('is lowercased, so an uppercase spelling of the source is still the same account', () => {
    const body = {
      destinationAccountId: 'AAAAAAAA-0000-4000-8000-00000000000B',
      amountInCents: 1,
    };
    expect(transferBodySchema.parse(body).destinationAccountId).toBe(
      'aaaaaaaa-0000-4000-8000-00000000000b',
    );
  });
});

describe('statement query', () => {
  it('defaults to 20 entries from the newest', () => {
    expect(statementQuerySchema.parse({})).toEqual({ limit: 20 });
  });

  it.each([
    ['1', 1],
    ['100', 100],
  ])('accepts a limit of %s', (limit, expected) => {
    expect(statementQuerySchema.parse({ limit }).limit).toBe(expected);
  });

  it.each(['0', '101', '-1', '1.5', '', 'ten', '1e1', ' 5', '0x5', '5\n', ['1', '2'], ['5']])(
    'refuses a limit of %j',
    (limit) => {
      expect(statementQuerySchema.safeParse({ limit }).success).toBe(false);
    },
  );

  it.each([1n, 42n, 9_223_372_036_854_775_807n])('reads back the cursor of %s', (sequence) => {
    expect(statementQuerySchema.parse({ cursor: encodeCursor(sequence) }).cursor).toBe(sequence);
  });

  it.each([
    ['an empty one', ''],
    ['what is not base64url', '!!!'],
    ['a raw number', '42'],
    ['one that decodes to a word', encode('abc')],
    ['zero', encode('0')],
    ['a negative number', encode('-1')],
    ['a fraction', encode('1.5')],
    ['a leading zero', encode('07')],
    ['a hexadecimal number', encode('0x10')],
    ['the first number past BIGINT', encode('9223372036854775808')],
    ['a number of a thousand digits', encode('9'.repeat(1_000))],
    ['a trailing newline', encode('42\n')],
    ['padding or characters the decoder skips', `${encodeCursor(42n)}=`],
    ['SQL', encode("1' OR 1=1")],
  ])('refuses a cursor that is %s', (_name, cursor) => {
    expect(statementQuerySchema.safeParse({ cursor }).success).toBe(false);
  });

  it('refuses an unknown parameter', () => {
    expect(statementQuerySchema.safeParse({ page: '2' }).success).toBe(false);
  });
});
