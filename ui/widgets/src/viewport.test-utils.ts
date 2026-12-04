// The viewport controls of the shared jsdom setup (tooling/vitest/jsdom.test-utils.ts), which
// vitest.config.ts's preset installs before every test file: `matchMedia` driven by a width, and
// `ResizeObserver`.
export { mediaListenerCount, setViewport } from '../../../tooling/vitest/jsdom.test-utils';
