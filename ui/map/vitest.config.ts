import solid from '@solidjs/vite-plugin';
import { defineProject, mergeConfig } from 'vitest/config';
import { solidTests } from '../../tooling/vitest/solid';

// The map components run in vitest's jsdom environment (D44), compiled by @solidjs/vite-plugin the way
// the site's build compiles them, on ONE copy of Solid: its browser dev build, which is what the
// goldens were recorded with (see the README). MapLibre itself can't run in jsdom, so the tests drive
// the components over a recording fake of it (src/fake-maplibre.test-utils.ts). The shared preset
// (tooling/vitest/solid.ts) says why Solid is pinned and sets up what jsdom lacks;
// src/browser-build.test.ts fails if it ever stops being one browser build.
export default defineProject(
  mergeConfig(solidTests(import.meta.url, { build: 'dev', dom: true }), {
    plugins: [solid()],
    test: { name: 'map' },
  }),
);
