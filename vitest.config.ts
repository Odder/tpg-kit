import { defineConfig } from 'vitest/config';

// One vitest project per package. A package sets its own environment in its own
// vitest.config.ts (core packages use `environment: 'node'`, which is also vitest's default).
export default defineConfig({
  test: {
    projects: [
      'packages/*',
      'ui/*',
      'tools/*',
      // The host's second project, its *.solid.test.ts (tools/host/vitest.config.solid.ts).
      'tools/host/vitest.config.solid.ts',
      'apps/*',
      // The shared test tooling's own tests (tooling/vitest/goldens.test.ts).
      'tooling/vitest',
    ],
  },
});
