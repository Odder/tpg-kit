import { defineProject } from 'vitest/config';

// An adapter, tested in the node environment. No global setup:
// the stores read `indexedDB` and `localStorage` when they're imported, so each test file installs
// what it needs (fake-indexeddb, a Map-backed Storage) and then imports a fresh copy. The DOM and
// canvas parts have no runtime tests here (README, "Tests").
export default defineProject({
  test: {
    name: 'browser',
    environment: 'node',
    // The equivalence corpora (datasets.golden.test.ts, a 20,001-row table among them) take seconds
    // under ci:local's parallel load; leave them room.
    testTimeout: 60_000,
  },
});
