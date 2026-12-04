import { defineProject } from 'vitest/config';

// An adapter, tested in the node environment: Node has fetch, Response and AbortSignal, and every
// test runs on a recording fetch (no network).
export default defineProject({
  test: {
    name: 'client',
    environment: 'node',
  },
});
