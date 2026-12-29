import { z } from 'zod';

/**
 * A path parameter naming an account, lowercased: ids come back from the database in lowercase, so
 * a comparison with the raw parameter would miss an uppercase one. Exported by `index.ts` for the
 * routes of other modules that take an account id.
 */
export const accountIdSchema = z.uuid().toLowerCase();

export const accountResponseSchema = z.object({
  id: z.uuid(),
  status: z.enum(['open', 'closed']),
  // Exact: a balance never passes Number.MAX_SAFE_INTEGER, which the entity and the database enforce.
  balanceInCents: z.int().min(0).max(Number.MAX_SAFE_INTEGER).meta({ example: 7_500 }),
  createdAt: z.iso.datetime(),
  closedAt: z.iso.datetime().nullable(),
});

// An object, not a bare array, so a cursor can be added later without breaking clients.
export const accountListResponseSchema = z.object({ items: z.array(accountResponseSchema) });

export type AccountResponse = z.infer<typeof accountResponseSchema>;
export type AccountListResponse = z.infer<typeof accountListResponseSchema>;
