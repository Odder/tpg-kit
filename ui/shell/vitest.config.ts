import { fileURLToPath } from 'node:url';
import solid from '@solidjs/vite-plugin';
import { defineProject, mergeConfig } from 'vitest/config';
import { solidTests } from '../../tooling/vitest/solid';

// The shell's tests run on the ui packages' shared preset (tooling/vitest/solid.ts), in vitest's
// jsdom environment, on ONE copy of Solid: its browser build, because the flags are reactive and on
// Solid's server build a memo computes once and never again (the preset says why), and the
// development one, as the other ui packages', because that's where Solid's checks are on: a write
// from a scope throws and a read nothing tracks warns, in the test that does it.
// src/browser-build.test.ts fails if this ever stops being the browser build. @solidjs/vite-plugin
// compiles the frame's components (src/frame/) and the ui packages' under them, as the site's
// build does.
//
// Two test files run in the node environment instead (a `@vitest-environment node` line at their
// top): the stores' equivalence run, whose page defines its own globals (stores-equiv/), and the
// mock session's, which checks the mock's default origin where there's no location. The preset's
// jsdom setup (what jsdom lacks: matchMedia, ResizeObserver) touches `window`, so the package sets
// it up through src/dom.setup.test-utils.ts, which loads it wherever there's a window, and only
// there (named by its full path, as the preset names its own, so a run from another root finds it).
// It is the preset's own module, so a test's setViewport
// drives the same matchMedia.
export default defineProject(
  mergeConfig(solidTests(import.meta.url, { build: 'dev' }), {
    plugins: [solid()],
    // A test that loads the platform's packages for the first time can take seconds in the loaded
    // workspace run.
    test: { name: 'shell', environment: 'jsdom', setupFiles: [fileURLToPath(new URL('./src/dom.setup.test-utils.ts', import.meta.url))], testTimeout: 30_000 },
  }),
);
