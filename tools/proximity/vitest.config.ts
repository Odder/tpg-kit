import { fileURLToPath } from 'node:url';
import solid from '@solidjs/vite-plugin';
import { defineProject, mergeConfig } from 'vitest/config';
import { solidTests } from '../../tooling/vitest/solid';

// The tool's tests, as the ui packages' run: Solid's browser build (one copy, this package's), in
// vitest's jsdom environment with what jsdom lacks (tooling/vitest/solid.ts). Three test files run in
// the node environment instead (a `@vitest-environment node` line at their top): the Analysis model's
// tests (src/analysis/{setups,roster,link-import}.test.ts), which install their own storage globals.
// The preset's jsdom setup touches `window`, so the package sets it up through
// src/dom.setup.test-utils.ts, which loads it wherever there's a window, and only there (named by its
// full path, as ui/shell's is).
export default defineProject(
  mergeConfig(solidTests(import.meta.url, { build: 'dev' }), {
    plugins: [solid()],
    test: {
      name: 'tool-proximity',
      environment: 'jsdom',
      setupFiles: [fileURLToPath(new URL('./src/dom.setup.test-utils.ts', import.meta.url))],
      testTimeout: 30_000,
    },
  }),
);
