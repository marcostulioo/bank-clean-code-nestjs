import swc from 'unplugin-swc';
import { defineConfig } from 'vitest/config';

// SWC (not esbuild) is required: esbuild does not emit decorator metadata, which Nest DI reads.
export const transform = swc.vite({ module: { type: 'es6' } });

export const UNIT_TESTS = ['test/unit/**/*.test.ts'];

export default defineConfig({
  plugins: [transform],
  test: {
    projects: [
      {
        extends: true,
        test: { name: 'unit', include: UNIT_TESTS },
      },
      {
        extends: true,
        test: { name: 'arch', include: ['test/arch/**/*.test.ts'], testTimeout: 60_000 },
      },
      {
        extends: true,
        test: {
          name: 'e2e',
          include: ['test/e2e/**/*.test.ts'],
          testTimeout: 60_000,
          hookTimeout: 120_000,
          globalSetup: ['test/support/postgres-global-setup.ts'],
        },
      },
    ],
  },
});
