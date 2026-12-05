// The equivalence harness (D44), shared by the ui packages: tooling/vitest/equiv.test-utils.ts. It
// renders a component, plays a script of DOM events on it and records everything a user or a caller
// could observe; the frame's cases and equivalence tests import it from this file.
export * from '../../../tooling/vitest/equiv.test-utils';

/** The packages the DOM goldens name in `recordedWith`: Solid, its DOM runtime and compiler, jsdom and vitest (the frame's add the router). */
export const RECORDED_WITH = ['solid-js', 'jsdom', '@solidjs/vite-plugin', 'vitest', '@solidjs/web'] as const;
