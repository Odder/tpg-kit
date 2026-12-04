import { defineProject, mergeConfig } from 'vitest/config';
import { solidTests } from '../../tooling/vitest/solid';

// The host's `solid` project, for its *.solid.test.ts: stores whose memos must really react, so
// Solid's browser production build (in node the
// server build computes a memo once and never again), in the node environment (each test brings its
// own globals: fake-indexeddb, Map-backed storages), 30 s a test (each one boots fresh copies of the
// whole host store). The root config lists this file beside the package's own vitest.config.ts,
// which leaves these tests out.
export default defineProject(
  mergeConfig(solidTests(import.meta.url, { build: 'prod' }), {
    test: { name: 'tool-host-solid', include: ['src/**/*.solid.test.ts'], testTimeout: 30_000 },
  }),
);
