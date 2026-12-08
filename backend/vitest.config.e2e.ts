import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: { tsconfigPaths: true },
  test: {
    globals: true,
    root: './',
    include: ['**/*.e2e-spec.ts'],
    globalSetup: ['./test/e2e-db.global-setup.ts'],
    setupFiles: ['./test/queue-isolation.ts', './test/supertest-body.ts'],
  },
});
