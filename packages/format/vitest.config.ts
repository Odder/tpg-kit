import { defineProject } from 'vitest/config';

// A core package: its tests run in the node environment, the runtime proof that it needs no
// browser (docs/architecture.md, "How the rules are enforced").
export default defineProject({
  test: {
    name: 'format',
    environment: 'node',
    // The golden corpus renders a few hundred thousand tokens (src/format.golden.test.ts); leave
    // room under ci:local's parallel load.
    testTimeout: 30_000,
  },
});
