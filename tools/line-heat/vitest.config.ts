import solid from '@solidjs/vite-plugin';
import { defineProject, mergeConfig } from 'vitest/config';
import { solidTests } from '../../tooling/vitest/solid';

// The tool's tests, as the ui packages' run: Solid's browser build (one copy, this package's) and
// jsdom (tooling/vitest/solid.ts).
export default defineProject(
  mergeConfig(solidTests(import.meta.url, { build: 'dev', dom: true }), {
    plugins: [solid()],
    test: { name: 'tool-line-heat', testTimeout: 30_000 },
  }),
);
