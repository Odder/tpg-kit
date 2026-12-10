// The packages the goldens name in `recordedWith`, and the versions the equivalence tests expect
// there: Solid, its DOM runtime and compiler, jsdom and vitest, and the router where a file's cases
// render in one.
export const RECORDED_WITH = ['solid-js', 'jsdom', '@solidjs/vite-plugin', 'vitest', '@solidjs/web'] as const;
export const RECORDED_WITH_ROUTER = [...RECORDED_WITH, '@solidjs/router'] as const;

export const VERSIONS = {
  'solid-js': '2.0.4',
  jsdom: '31.0.1',
  '@solidjs/vite-plugin': '3.0.1',
  vitest: '5.1.2',
  '@solidjs/web': '2.0.4',
} as const;
export const VERSIONS_WITH_ROUTER = { ...VERSIONS, '@solidjs/router': '2.0.1' } as const;
