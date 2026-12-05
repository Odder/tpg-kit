import solid from '@solidjs/vite-plugin';
import { defineProject, mergeConfig } from 'vitest/config';
import { solidTests } from '../../tooling/vitest/solid';

// The site's own checks (src/site.test.ts): its manifests pass the registry, and its Tailwind
// safelist is its nav's. jsdom and Solid's browser build, as the ui packages' tests (the site config
// loads the shell).
export default defineProject(
  mergeConfig(solidTests(import.meta.url, { build: 'dev', dom: true }), {
    plugins: [solid()],
    test: { name: 'gallery-app', include: ['src/**/*.test.ts'], testTimeout: 30_000 },
  }),
);
