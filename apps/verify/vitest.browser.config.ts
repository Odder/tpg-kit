import { defineProject } from 'vitest/config';

// The browser check (src/offline.browser.test.ts): the built file opened from disk in Chromium with the
// network blocked. Outside ci:local, like the gallery's shots (it needs a browser:
// `pnpm --filter verify check:offline`). Node, one file at a time.

export default defineProject({
  test: {
    name: 'verify-browser',
    environment: 'node',
    include: ['src/**/*.browser.test.ts'],
    testTimeout: 120_000,
    hookTimeout: 300_000,
    fileParallelism: false,
  },
});
