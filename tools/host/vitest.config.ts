import solid from '@solidjs/vite-plugin';
import { configDefaults, defineProject, mergeConfig } from 'vitest/config';
import { solidTests } from '../../tooling/vitest/solid';

// The tool's tests, as the ui packages' run: Solid's browser build (one copy, this package's) and
// jsdom (tooling/vitest/solid.ts). The *.solid.test.ts run in the host's `solid` project instead
// (vitest.config.solid.ts).
export default defineProject(
  mergeConfig(solidTests(import.meta.url, { build: 'dev', dom: true }), {
    plugins: [solid()],
    test: { name: 'tool-host', exclude: [...configDefaults.exclude, 'src/**/*.solid.test.ts'], testTimeout: 30_000 },
  }),
);
