import { z } from 'zod';
import { MAX_OPERATION_CENTS, MIN_OPERATION_CENTS } from '../../../shared/domain/money.js';
import { accountIdSchema } from '../../accounts/index.js';

// The limits live in the domain; the schema applies them early so the client gets the field name.
// `z.int()` also refuses `10.5`, `"100"` and anything past Number.MAX_SAFE_INTEGER, so `BigInt()`
// of the result is exact and cannot throw.
const amountInCents = z
  .int()
  .min(Number(MIN_OPERATION_CENTS))
  .max(Number(MAX_OPERATION_CENTS))
  .meta({ example: 2_500 });

export const amountBodySchema = z.strictObject({ amountInCents });

const EXAMPLE_ACCOUNT = '9e72f5ce-6807-4a3c-876c-2972c998cbbd';
const EXAMPLE_DESTINATION = '8e2223cf-71e7-4dc0-b00d-1e934b25a3ac';

export const transferBodySchema = z.strictObject({
  destinationAccountId: accountIdSchema.meta({ example: EXAMPLE_DESTINATION }),
  amountInCents,
});

const MAX_SEQUENCE = 9_223_372_036_854_775_807n; // The largest BIGINT.

/**
 * Where the next page starts, opaque to clients: only a value this API returned is accepted, so
 * what is inside can change.
 */
export function encodeCursor(sequence: bigint): string {
  return Buffer.from(String(sequence)).toString('base64url');
}

function decodeCursor(cursor: string): bigint | undefined {
  const text = Buffer.from(cursor, 'base64url').toString();
  if (!/^[1-9]\d{0,18}$/.test(text)) return undefined;
  const sequence = BigInt(text);
  // Encoded again and compared, because the decoder skips characters it does not know.
  return sequence <= MAX_SEQUENCE && encodeCursor(sequence) === cursor ? sequence : undefined;
}

const LIMIT_RANGE = { minimum: 1, maximum: 100 };

export const statementQuerySchema = z.strictObject({
  // A query string is text, and only plain digits count as a number: coercion alone would take
  // ' 5' and '1e1'. OpenAPI would show the text, so `meta` names the integer it stands for. For the
  // same reason the digits are checked with `refine` (`regex` adds a pattern) and converted without
  // `transform` (Zod documents no default for a schema that has one).
  limit: z
    .string()
    .refine((text) => /^\d{1,3}$/.test(text), 'must be a whole number')
    .pipe(z.coerce.number<string>().int().min(LIMIT_RANGE.minimum).max(LIMIT_RANGE.maximum))
    .default(20)
    .meta({ type: 'integer', ...LIMIT_RANGE, description: 'Entries per page' }),
  cursor: z
    .string()
    .transform((value, ctx) => {
      const sequence = decodeCursor(value);
      if (sequence !== undefined) return sequence;
      ctx.addIssue({ code: 'custom', message: 'must be a nextCursor returned by this API' });
      return z.NEVER;
    })
    .optional()
    .meta({ description: 'The nextCursor of the previous page' }),
});

const type = z.enum(['deposit', 'withdrawal', 'transfer']);
// Without an example the documentation shows the largest value allowed.
const balanceAfterInCents = z.int().min(0).max(Number.MAX_SAFE_INTEGER).meta({ example: 7_500 });

const movementResponseSchema = z.object({
  transactionId: z.uuid(),
  type,
  accountId: z.uuid(),
  amountInCents,
  balanceAfterInCents,
  counterpartyAccountId: z.uuid().nullable(),
  createdAt: z.iso.datetime(),
});

/** The documented response of one money route: the shape they share, with the route's own type. */
const documentedMovement = (own: z.infer<typeof type>, counterpartyAccountId: string | null) =>
  movementResponseSchema.extend({ type: z.literal(own) }).meta({
    example: {
      transactionId: 'f375b547-b155-45ef-b41f-b72fcc9e7904',
      type: own,
      accountId: EXAMPLE_ACCOUNT,
      amountInCents: 2_500,
      balanceAfterInCents: 7_500,
      counterpartyAccountId,
      createdAt: '2026-12-28T21:40:33.730Z',
    } satisfies MovementResponse,
  });

export const depositResponseSchema = documentedMovement('deposit', null);
export const withdrawalResponseSchema = documentedMovement('withdrawal', null);
export const transferResponseSchema = documentedMovement('transfer', EXAMPLE_DESTINATION);

export const statementResponseSchema = z.object({
  items: z.array(
    z.object({
      entryId: z.uuid(),
      transactionId: z.uuid(),
      type,
      direction: z.enum(['debit', 'credit']),
      amountInCents,
      balanceAfterInCents,
      counterpartyAccountId: z.uuid().nullable(),
      createdAt: z.iso.datetime(),
    }),
  ),
  nextCursor: z.string().nullable(),
});

export type AmountBody = z.infer<typeof amountBodySchema>;
export type TransferBody = z.infer<typeof transferBodySchema>;
export type StatementQueryParams = z.infer<typeof statementQuerySchema>;
export type MovementResponse = z.infer<typeof movementResponseSchema>;
export type StatementResponse = z.infer<typeof statementResponseSchema>;
