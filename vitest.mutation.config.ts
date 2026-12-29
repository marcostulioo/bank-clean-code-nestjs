import { defineConfig } from 'vitest/config';
import { UNIT_TESTS, transform } from './vitest.config.js';

// Stryker's Vitest runner cannot pick one project of vitest.config.ts, and it would also start the
// e2e project (Docker). Mutants are judged by the unit tests only: fast, and no database.
export default defineConfig({
  plugins: [transform],
  test: { name: 'unit', include: UNIT_TESTS },
});
