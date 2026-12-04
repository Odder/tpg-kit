import { defineProject } from 'vitest/config';

// A core package: its tests run in the node environment, the runtime proof that it needs no
// browser (docs/architecture.md, "How the rules are enforced"). IndexedDB comes from
// fake-indexeddb, BroadcastChannel from Node. The equivalence corpus runs 80 two-tab scenarios
// (src/equiv.test.ts); leave room under ci:local's parallel load.
export default defineProject({
  test: {
    name: 'host-db',
    environment: 'node',
    testTimeout: 60_000,
  },
});
