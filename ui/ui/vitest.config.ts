import solid from '@solidjs/vite-plugin';
import { defineProject, mergeConfig } from 'vitest/config';
import { solidTests } from '../../tooling/vitest/solid';

// The components render in vitest's jsdom environment (D44), compiled by vite-plugin-solid the way
// the site's build compiles them, on ONE copy of Solid: its browser dev build, which is what
// vite-plugin-solid picks here and what the goldens were recorded with (see the README). The shared
// preset (tooling/vitest/solid.ts) says why it's pinned, and sets up what jsdom lacks (matchMedia,
// ResizeObserver: tooling/vitest/jsdom.test-utils.ts). src/browser-build.test.ts fails if it ever
// stops being one browser build.
export default defineProject(
  mergeConfig(solidTests(import.meta.url, { build: 'dev', dom: true }), {
    plugins: [solid()],
    test: { name: 'ui' },
  }),
);
