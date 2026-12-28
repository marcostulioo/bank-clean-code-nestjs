import { describe, expect, it } from 'vitest';
import { accountIdSchema } from '../../../../src/modules/accounts/index.js';

describe('accountIdSchema', () => {
  it('lowercases the id, so it compares equal to the one the database returns', () => {
    expect(accountIdSchema.parse('AAAAAAAA-0000-4000-8000-00000000000B')).toBe(
      'aaaaaaaa-0000-4000-8000-00000000000b',
    );
  });

  it('refuses what is not a uuid', () => {
    expect(accountIdSchema.safeParse('not-a-uuid').success).toBe(false);
  });
});
