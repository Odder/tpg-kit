import { fileURLToPath } from 'node:url';
import solid from '@solidjs/vite-plugin';
import { defineProject, mergeConfig } from 'vitest/config';
import { solidTests } from '../../tooling/vitest/solid';

// The tool's tests, as the ui packages' run: Solid's browser build (one copy, this package's), in
// vitest's jsdom environment with what jsdom lacks (tooling/vitest/solid.ts). One test file runs in
// the node environment instead (a `@vitest-environment node` line at its top): parse.worker.test.ts,
// which plays the parse client's golden cases in the environment @tpg-kit/import recorded them in
// (Node's Blob and structuredClone). The preset's jsdom setup touches `window`, so the package sets
// it up through src/dom.setup.test-utils.ts, which loads it wherever there's a window, and only there
// (named by its full path, as ui/shell's is).
export default defineProject(
  mergeConfig(solidTests(import.meta.url, { build: 'dev' }), {
    plugins: [solid()],
    test: {
      name: 'tool-csv',
      environment: 'jsdom',
      setupFiles: [fileURLToPath(new URL('./src/dom.setup.test-utils.ts', import.meta.url))],
      testTimeout: 30_000,
    },
  }),
);
