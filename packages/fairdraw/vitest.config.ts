import { defineProject } from 'vitest/config';

// A core package: its tests run in the node environment, the runtime proof that it needs no
// browser (docs/architecture.md, "How the rules are enforced").
export default defineProject({
  test: {
    name: 'fairdraw',
    environment: 'node',
    // The golden cases replay a few hundred draws, and replay.test.ts draws on the real Natural
    // Earth countries (11 MB); leave room under ci:local's parallel load.
    testTimeout: 30_000,
  },
});
