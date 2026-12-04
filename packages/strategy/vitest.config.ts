import { defineProject } from 'vitest/config';

// A core package: its tests run in the node environment, the runtime proof that it needs no
// browser (docs/architecture.md, "How the rules are enforced"). The golden tests run geo-wasm's
// strategy kernel single-threaded, loaded from bytes; leave room under ci:local's parallel load.
export default defineProject({
  test: {
    name: 'strategy',
    environment: 'node',
    testTimeout: 30_000,
  },
});
