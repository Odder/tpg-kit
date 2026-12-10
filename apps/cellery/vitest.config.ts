import { fileURLToPath } from 'node:url';
import solid from '@solidjs/vite-plugin';
import { defineProject, mergeConfig } from 'vitest/config';
import { solidTests } from '../../tooling/vitest/solid';

// Two kinds of tests, in the node environment unless a file says otherwise:
// - the private-code guard's (vite/*.test.ts): each one lays out a small repo with a private/ folder
//   under the OS temp folder and runs a real Vite build on it with the guard; and the site's head
//   (vite/site-head.test.ts);
// - the site's (src/*.test.ts): its manifests against recorded lists, its servers, and the site
//   rendered at every recorded URL (`@vitest-environment jsdom`). They load the shell and the tools, so
//   Solid's browser build, one copy of it, as the ui packages' tests (tooling/vitest/solid.ts). The
//   site is the public one: virtual:tpg-private-tools is no private tools here, as in a public build.
export default defineProject(
  mergeConfig(solidTests(import.meta.url, { build: 'dev' }), {
    plugins: [solid()],
    resolve: {
      alias: [{ find: /^virtual:tpg-private-tools$/, replacement: fileURLToPath(new URL('./src/no-private-tools.test-utils.ts', import.meta.url)) }],
    },
    test: {
      name: 'cellery',
      environment: 'node',
      include: ['vite/**/*.test.ts', 'src/**/*.test.ts', 'test/**/*.test.ts'],
      // A Vite build per guard test; the site's render (routes.test.ts's beforeAll) loads every package,
      // which takes seconds in the loaded workspace run.
      testTimeout: 60_000,
      hookTimeout: 120_000,
    },
  }),
);
