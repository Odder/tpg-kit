// The vitest preset for the ui packages' tests: Solid's browser build, one copy of it, and, for
// component tests, vitest's jsdom environment with what jsdom lacks (jsdom.test-utils.ts). A ui
// package's vitest.config.ts merges what it needs on top:
//
//   export default defineProject(
//     mergeConfig(solidTests(import.meta.url, { build: 'dev', dom: true }), { plugins: [solid()], test: { name: 'ui' } }),
//   );
//
// - Solid's BROWSER build. In node, the `node` export condition picks Solid's server build, where
//   a memo computes once and never again, an effect never runs and a store is a plain object: a
//   reactivity test there proves nothing. So the preset aliases the three entry points to their
//   browser builds.
// - ONE copy of it. The aliases point into the package's own node_modules/solid-js, and solid-js
//   is inlined, so Vite resolves it (with these aliases) instead of handing it to Node, which would
//   load the server build again. Without that, the workspace run (the root `pnpm test`, where a
//   package is one project among many) loaded a second solid-js under solid-js/web: `render` built
//   its root in one copy and the components ran in the other, so nothing reacted.
// - `build`: 'prod' is the browser production build (dist/solid.js …); 'dev' the browser dev build
//   (dist/dev.js …), which vite-plugin-solid picks for components.
//
// Each package's src/browser-build.test.ts fails if its tests ever stop running on one browser build.

import { fileURLToPath } from 'node:url';
import type { UserWorkspaceConfig } from 'vitest/config';

export interface SolidTestsOptions {
  /** Solid's browser production build ('prod') or its browser dev build ('dev'). */
  build: 'prod' | 'dev';
  /** jsdom, with jsdom.test-utils.ts set up before every test file; otherwise the node environment. */
  dom?: boolean;
}

const ENTRIES = {
  prod: { solid: 'dist/solid.js', web: 'web/dist/web.js', store: 'store/dist/store.js' },
  dev: { solid: 'dist/dev.js', web: 'web/dist/dev.js', store: 'store/dist/dev.js' },
} as const;

/** The preset for the ui package whose vitest.config.ts passes its `import.meta.url`: Solid is the copy in its node_modules. */
export function solidTests(configUrl: string, { build, dom = false }: SolidTestsOptions): UserWorkspaceConfig {
  const solid = (file: string) => fileURLToPath(new URL(`./node_modules/solid-js/${file}`, configUrl));
  const entry = ENTRIES[build];
  return {
    resolve: {
      alias: [
        { find: /^solid-js\/store$/, replacement: solid(entry.store) },
        { find: /^solid-js\/web$/, replacement: solid(entry.web) },
        { find: /^solid-js$/, replacement: solid(entry.solid) },
      ],
    },
    test: {
      environment: dom ? 'jsdom' : 'node',
      ...(dom ? { setupFiles: [fileURLToPath(new URL('./jsdom.test-utils.ts', import.meta.url))] } : {}),
      server: { deps: { inline: [/solid-js/] } },
    },
  };
}
