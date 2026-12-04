import { defineProject } from 'vitest/config';

// A core package: its tests run in the node environment, the runtime proof that it needs no
// browser (docs/architecture.md, "How the rules are enforced").
export default defineProject({
  test: {
    name: 'geodata',
    environment: 'node',
    // Two tests hash all 52 MB of data: about 1 s alone, but over the 5 s default under ci:local's
    // parallel load. The same budget as the other heavy packages.
    testTimeout: 30_000,
  },
});
