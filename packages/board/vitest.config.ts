import { defineProject } from 'vitest/config';

// A core package: its tests run in the node environment, the runtime proof that it needs no
// browser (docs/architecture.md, "How the rules are enforced").
export default defineProject({
  test: {
    name: 'board',
    environment: 'node',
    // The golden corpus scores and folds a few hundred synthetic competitions
    // (src/*.golden.test.ts); leave room under ci:local's parallel load.
    testTimeout: 30_000,
  },
});
