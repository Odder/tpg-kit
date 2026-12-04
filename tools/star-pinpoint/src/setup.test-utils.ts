// The tool's test setup: what jsdom lacks (tooling/vitest/jsdom.test-utils.ts, the ui preset's setup
// file) for the page's tests, which run in jsdom. The star Worker's round trip runs in node
// (sky-worker.equivalence.test.ts, `@vitest-environment node`): a Worker's world, with no window,
// where Vite also leaves `new URL(…, import.meta.url)` alone (@tpg-kit/browser's story harness reads
// the sky's data files that way).
export {};

if (typeof window !== 'undefined') await import('../../../tooling/vitest/jsdom.test-utils');
