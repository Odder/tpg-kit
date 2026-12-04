import { defineProject } from 'vitest/config';

// Its own layer, but universal like a core package: the tests run in the node environment.
export default defineProject({
  test: {
    name: 'tokens',
    environment: 'node',
  },
});
