import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    projects: [
      { test: { name: 'domain', root: 'packages/domain', include: ['test/**/*.test.ts'] } },
      { test: { name: 'connectors', root: 'packages/connectors', include: ['test/**/*.test.ts'] } },
      { test: { name: 'db', root: 'packages/db', include: ['test/**/*.test.ts'], testTimeout: 600_000, hookTimeout: 600_000, fileParallelism: false } },
      { test: { name: 'api', root: 'apps/api', include: ['test/**/*.test.ts'], testTimeout: 120_000, hookTimeout: 600_000 } },
      { test: { name: 'web', root: 'apps/web', include: ['test/**/*.test.ts'], environment: 'jsdom' } },
    ],
  },
});
