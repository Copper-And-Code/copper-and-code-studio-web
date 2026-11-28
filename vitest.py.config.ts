import { defineConfig } from 'vitest/config';

// Tests of upstream's Python running in Pyodide under Node. The board's calls use stack
// switching (JSPI), which Node 22 has behind a flag.
export default defineConfig({
  test: {
    // tests/hw/ runs only with LMS_BOARD_PORT set, on a real board
    include: ['tests/py/**/*.test.ts', 'tests/hw/**/*.test.ts'],
    setupFiles: ['tests/unit/setup.ts'],
    testTimeout: 60_000,
    execArgv: ['--experimental-wasm-jspi'],
    // only with --coverage (pnpm coverage); scripts/coverage.mjs puts the suites together
    coverage: {
      provider: 'v8',
      include: ['src/**/*.{ts,js}'],
      reporter: ['json'],
      reportsDirectory: 'coverage/py',
    },
  },
});
