import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['tests/**/*.test.ts'],
    environment: 'node',
    // Tests share no state; each one gets its own temporary ACTIONTRACK_HOME.
    restoreMocks: true,
  },
});
