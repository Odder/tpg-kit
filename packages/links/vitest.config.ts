import { defineProject } from 'vitest/config';

// A core package: its tests run in the node environment, the runtime proof that it needs no
// browser (docs/architecture.md, "How the rules are enforced").
export default defineProject({
  test: {
    name: 'links',
    environment: 'node',
    // The golden cases (src/links.golden.test.ts) encode thousands of states, and the
    // lattice encoder's search is slow on wide point sets, so leave room under ci:local's
    // parallel load.
    testTimeout: 30_000,
  },
});
