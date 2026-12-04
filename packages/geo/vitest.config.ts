import { defineProject } from 'vitest/config';

// A core package: its tests run in the node environment, the runtime proof that it needs no
// browser (docs/architecture.md, "How the rules are enforced").
export default defineProject({
  test: {
    name: 'geo',
    environment: 'node',
    // radius/engine.test.ts's "stays within the vertex budget at scale" takes about 3.5 s alone,
    // and ran past vitest's 5 s default under ci:local's parallel load.
    testTimeout: 30_000,
  },
});
