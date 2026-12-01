import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['tests/**/*.test.ts'],
    // Builds dist/ once, for the tests that spawn dist/bin.js (tests/e2e).
    globalSetup: ['tests/e2e/build.global.ts'],
    environment: 'node',
    // Tests share no state; each one gets its own temporary ACTIONTRACK_HOME.
    restoreMocks: true,
  },
});
