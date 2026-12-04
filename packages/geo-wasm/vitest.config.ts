import { defineProject } from 'vitest/config';

// An adapter, tested in the node environment: the kernels load from bytes and run
// single-threaded. The thread pool needs Workers and cross-origin isolation, so it's left to
// browser tests.
export default defineProject({
  test: {
    name: 'geo-wasm',
    environment: 'node',
    setupFiles: ['./src/test-setup.ts'],
  },
});
