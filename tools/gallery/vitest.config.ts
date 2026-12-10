import solid from '@solidjs/vite-plugin';
import { defineProject, mergeConfig } from 'vitest/config';
import { solidTests } from '../../tooling/vitest/solid';

// The gallery's own tests: the search, the four packages' entries together (ids unique, every state
// reachable), the manifest, the coverage helper's own checks, and the walk that proves no main entry
// reaches a gallery file. They load the packages' gallery files, so Solid's browser build and jsdom,
// as the ui packages' tests have them (tooling/vitest/solid.ts).
export default defineProject(
  mergeConfig(solidTests(import.meta.url, { build: 'dev', dom: true }), {
    plugins: [solid()],
    // The first test to load all four packages' entries can take seconds in the loaded workspace run.
    test: { name: 'gallery', testTimeout: 120_000 },
  }),
);
