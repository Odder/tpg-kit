import { defineProject } from 'vitest/config';

// A core package: its tests run in the node environment, the runtime proof that it needs no
// browser (docs/architecture.md, "How the rules are enforced").
export default defineProject({
  test: {
    name: 'connections',
    environment: 'node',
  },
});
