import solid from '@solidjs/vite-plugin';
import { defineProject, mergeConfig } from 'vitest/config';
import { solidTests } from '../../tooling/vitest/solid';

// The verifier's tests: Solid's browser build (one copy, this package's: tooling/vitest/solid.ts), in
// the node environment unless a file says otherwise. The equivalence test says jsdom (see the
// README); the build's test runs a real Vite build. The browser check of the built file is the other
// config (vitest.browser.config.ts), outside
// ci:local.
export default defineProject(
  mergeConfig(solidTests(import.meta.url, { build: 'dev' }), {
    plugins: [solid()],
    // What a build for no site has (vite.config.ts): the tests that read a stored draw put their own Worker in.
    define: { __VERIFY_WORKER__: 'null' },
    test: { name: 'verify', exclude: ['**/node_modules/**', 'src/**/*.browser.test.ts'], testTimeout: 60_000 },
  }),
);
