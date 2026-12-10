import { fileURLToPath } from 'node:url';
import solid from '@solidjs/vite-plugin';
import { defineProject, mergeConfig } from 'vitest/config';
import { solidTests } from '../../tooling/vitest/solid';

// The tool's tests, as the ui packages' run: Solid's browser build (one copy, this package's) and
// jsdom (tooling/vitest/solid.ts), with one change: the setup file is src/setup.test-utils.ts, which
// installs the preset's jsdom additions only where there's a window, so the star Worker's round trip
// can run in node (see the README).
const preset = solidTests(import.meta.url, { build: 'dev', dom: true });

export default defineProject(
  mergeConfig(
    { ...preset, test: { ...preset.test, setupFiles: [fileURLToPath(new URL('./src/setup.test-utils.ts', import.meta.url))] } },
    {
      plugins: [solid()],
      test: { name: 'tool-star-pinpoint', testTimeout: 30_000 },
    },
  ),
);
