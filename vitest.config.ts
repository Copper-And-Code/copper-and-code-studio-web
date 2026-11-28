import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['tests/unit/**/*.test.ts'],
    setupFiles: ['tests/unit/setup.ts'],
    // only with --coverage (pnpm coverage); scripts/coverage.mjs puts the suites together
    coverage: {
      provider: 'v8',
      include: ['src/**/*.{ts,js}'],
      reporter: ['json'],
      reportsDirectory: 'coverage/unit',
    },
  },
});
