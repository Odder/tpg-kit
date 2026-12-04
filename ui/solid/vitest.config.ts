import { defineProject, mergeConfig } from 'vitest/config';
import { solidTests } from '../../tooling/vitest/solid';

// Every test here is about reactivity, so they all run on Solid's BROWSER build, its production
// build, and one copy of it: the shared preset in tooling/vitest/solid.ts says why. The tests still
// run in the node environment: nothing here needs a DOM (`document` is stubbed where a test needs
// one). src/browser-build.test.ts fails if this ever stops being the browser build.
export default defineProject(
  mergeConfig(solidTests(import.meta.url, { build: 'prod' }), {
    test: {
      name: 'solid',
      // host-db's db tests and its equivalence corpus run here too, through the real adapter.
      testTimeout: 60_000,
    },
  }),
);
