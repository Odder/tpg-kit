import { defineProject } from 'vitest/config';

// A core package: its tests run in the node environment, the runtime proof that it needs no
// browser (docs/architecture.md, "How the rules are enforced").
export default defineProject({
  test: {
    name: 'geocoder',
    environment: 'node',
    // geocoder-index.test.ts walks every edge of the country map for its reference answers
    // (about 3 s alone); leave room under ci:local's parallel load. The OpenStreetMap
    // draws keep their own 120 s timeouts.
    testTimeout: 30_000,
  },
});
