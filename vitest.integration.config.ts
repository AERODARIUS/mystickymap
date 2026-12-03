import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['tests/integration/**/*.test.ts'],
    setupFiles: ['tests/network-guard.mjs'],
    env: { SPOTHEON_TEST_NETWORK: 'emulators' },
    fileParallelism: false,
    hookTimeout: 20_000,
    testTimeout: 20_000,
  },
});
