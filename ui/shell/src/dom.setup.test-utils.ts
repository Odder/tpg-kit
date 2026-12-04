// The preset's jsdom setup (tooling/vitest/jsdom.test-utils.ts: matchMedia driven by a viewport
// width, and ResizeObserver), loaded before every test file that has a window: every one but the
// two that run in the node environment (vitest.config.ts says which). The same module a test
// imports for setViewport, so both drive one viewport.
if (typeof window !== 'undefined') await import('../../../tooling/vitest/jsdom.test-utils');

export {};
