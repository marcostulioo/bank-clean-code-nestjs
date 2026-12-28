import { z } from 'zod';

export const accountIdSchema = z.uuid();

export const accountResponseSchema = z.object({
  id: z.uuid(),
  status: z.enum(['open', 'closed']),
  // Exact: a balance never passes Number.MAX_SAFE_INTEGER, which the entity and the database enforce.
  balanceInCents: z.int().min(0).max(Number.MAX_SAFE_INTEGER),
  createdAt: z.iso.datetime(),
  closedAt: z.iso.datetime().nullable(),
});

export const accountListResponseSchema = z.array(accountResponseSchema);

export type AccountResponse = z.infer<typeof accountResponseSchema>;
