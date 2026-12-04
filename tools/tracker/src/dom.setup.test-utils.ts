// The preset's jsdom setup (tooling/vitest/jsdom.test-utils.ts: matchMedia driven by a viewport
// width, and ResizeObserver), loaded before every test file that has a window: every one but
// tiles.worker.test.ts, which runs in the node environment (vitest.config.ts says why). The same
// module the equivalence harness imports for setViewport, so both drive one viewport.
if (typeof window !== 'undefined') await import('../../../tooling/vitest/jsdom.test-utils');

export {};
