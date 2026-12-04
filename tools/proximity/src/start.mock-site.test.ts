// start() on a mock site: the same reload as start.worker-site.test.ts, on a site whose backend
// is the mock (D40). The site's fetch is the mock backend's network, which serves its own synthetic My
// Maps (the map of areas and the trackers' maps, packages/client/src/mock/seed.ts), so the restore never
// reaches the global fetch and nothing leaves the mock; the stores end as they do on a Worker site.
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
// The shell's own handle on the mock backend (its control: the requests the network saw), which @tpg-kit/shell/api keeps to itself.
import { siteMockBackend } from '../../../ui/shell/src/api/site-api';
import { ASKED, installProximitySite, settle, STORED } from './start.site.test-utils';

const global = vi.fn((..._args: unknown[]) => Promise.resolve(new Response('', { status: 503 })));

beforeAll(async () => {
  localStorage.clear();
  for (const [k, v] of Object.entries(STORED)) localStorage.setItem(k, v);
  vi.stubGlobal('fetch', global);
  installProximitySite({ kind: 'mock' });
  await siteMockBackend();
  await settle();
});

afterAll(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
});

describe('start() on a mock site', () => {
  it("asks the mock's network for both maps, which answers them, and never the global fetch", async () => {
    const mock = await siteMockBackend();
    expect(mock).not.toBeNull();
    const maps = mock?.control.requests().filter((r) => r.url.startsWith('https://www.google.com/')) ?? [];
    expect(maps.map((r) => [r.url, r.route, r.outcome])).toEqual(ASKED.map((u) => [u, 'mymaps GET /maps/d/kml', 200]));
    expect(global.mock.calls.filter((c) => String(c[0]).startsWith('https://www.google.com/'))).toEqual([]);
  });

  it('restores both stores from the mock maps, as on a Worker site', async () => {
    const filter = await import('./stores/polygon-filter');
    const overlay = await import('./stores/kml-overlay');
    expect(filter.polygonFilterData()?.features.map((f) => f.properties?.name)).toEqual(['Area A', 'Area B']);
    expect([filter.polygonFilterMode(), filter.polygonFilterActive()]).toEqual(['outside', true]);
    expect(overlay.kmlData()?.features.length).toBe(21);
    expect(localStorage.getItem('tpg_polygon_filter_url')).toBe(STORED.tpg_polygon_filter_url);
  });
});
