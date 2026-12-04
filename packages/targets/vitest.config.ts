import { defineProject } from 'vitest/config';

// A core package: its tests run in the node environment, the runtime proof that it needs no
// browser (docs/architecture.md, "How the rules are enforced").
export default defineProject({
  test: {
    name: 'targets',
    environment: 'node',
    // The golden cases run each draw twenty ways (src/generator.golden.test.ts); the slowest takes
    // about a second alone, so leave room under ci:local's parallel load. The long draws set
    // their own longer timeouts.
    testTimeout: 30_000,
  },
});
