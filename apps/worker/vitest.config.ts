import { defineProject } from 'vitest/config';

// The Worker's tests, in Node: the gate's and the config's, and the contract suite on Miniflare
// (workerd), a fresh instance per scenario (test/miniflare/contract.test.ts). They bundle the Worker
// with esbuild first, and the router's equivalence test loads the source as a module. The handlers'
// own unit tests sit beside their files in src/.
export default defineProject({
  test: {
    name: 'worker',
    environment: 'node',
    include: ['test/**/*.test.ts', 'src/**/*.test.ts'],
    testTimeout: 60_000,
    // The contract scenarios run this many Miniflare instances at a time.
    maxConcurrency: 6,
    // And one test file at a time: every Miniflare file starting its instances at once
    // (the contract, the replay, the foreign-app check...) is more workerd than a loaded machine
    // takes, and their fetches fail as lost connections. One at a time they take about 2.5 minutes,
    // inside the workspace run's own time.
    fileParallelism: false,
    hookTimeout: 120_000,
  },
});
