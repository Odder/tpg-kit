// The page load stores.cases.test-utils.ts plays on: fresh copies of the tool's modules, in the
// recording's order: the polygon filter and the KML overlay, then the tool's start(), which restores
// them, then the rest. The test file mocks @tpg-kit/shell/api with a Worker site's siteFetch (the global
// fetch, looked up at each call), so the cases' fetch answers; start.worker-site.test.ts and
// start.mock-site.test.ts run the real one, on a Worker site and on a mock site.
import { vi } from 'vitest';
import type { ProximityApi } from './stores.cases.test-utils';

export async function loadPort(): Promise<ProximityApi> {
  vi.resetModules();
  const polygonFilter = await import('./stores/polygon-filter');
  const kmlOverlay = await import('./stores/kml-overlay');
  (await import('./start')).start();
  return {
    polygonFilter,
    kmlOverlay,
    analysis: await import('./stores/analysis'),
    closest: await import('./stores/closest'),
    targets: await import('./stores/targets'),
    setups: await import('./analysis/setups'),
    roster: await import('./analysis/roster'),
    share: await import('./analysis/share'),
    linkImport: await import('./analysis/link-import'),
    savedTarget: await import('./saved-target'),
    solid: await import('solid-js'),
  };
}
