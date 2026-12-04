// start() on a Worker site: a reload, through the real shell. With a filter and an overlay stored,
// installing the site runs the tool's start(), which reads both links (the filter first) and asks
// Google My Maps for each map's KML export with the site's fetch, which on a Worker site is the global
// one: the same URL, no options (the goldens of stores.equivalence.test.ts show the recorded modules
// asking exactly these). Both stores then hold what the maps hold.
import { MOCK_AREA_MAP, trackerMaps } from '@tpg-kit/client/mock';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { recording } from '../../../tooling/vitest/goldens.test-utils';
import goldenFile from './__fixtures__/stores-goldens.json';
import { ASKED, installProximitySite, settle, STORED } from './start.site.test-utils';

const asked: unknown[][] = [];

beforeAll(async () => {
  localStorage.clear();
  for (const [k, v] of Object.entries(STORED)) localStorage.setItem(k, v);
  vi.stubGlobal(
    'fetch',
    vi.fn((...args: unknown[]) => {
      asked.push(args);
      const url = String(args[0]);
      const mid = url.startsWith('https://www.google.com/maps/d/kml?') ? new URL(url).searchParams.get('mid') : null;
      const kml = mid === MOCK_AREA_MAP.mid ? MOCK_AREA_MAP.kml : mid === 'mock-alpha-1' ? trackerMaps().get(mid) : undefined;
      return Promise.resolve(
        kml === undefined
          ? new Response('', { status: 503 })
          : new Response(kml, { status: 200, headers: { 'Content-Type': 'application/vnd.google-earth.kml+xml' } }),
      );
    }),
  );
  installProximitySite({ kind: 'worker', url: 'https://api.example.invalid', discordClientId: 'test-client-id' });
  await settle();
});

afterAll(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
});

describe('start() on a Worker site', () => {
  it.skipIf(recording())('asks My Maps for the stored filter and overlay with the global fetch, as recorded: the same URLs, no options', () => {
    const google = asked.filter((a) => String(a[0]).startsWith('https://www.google.com/'));
    expect(google.map((a) => a[0])).toEqual(ASKED);
    // the site's fetch passes the call's options on, and the store's call gives none
    for (const a of google) expect(a[1]).toBeUndefined();
    // the recorded requests on the same reload (the goldens' start case)
    const old = (goldenFile as unknown as Record<string, string[]>)['start: a reload with a stored filter and overlay restores both, the filter first'];
    const from = old.indexOf('== load');
    expect(old.slice(from, old.indexOf('== reload')).filter((l) => l.startsWith('fetch '))).toEqual(ASKED.map((u) => `fetch ${u}`));
  });

  it('restores both stores from the maps, the filter in its stored mode', async () => {
    const filter = await import('./stores/polygon-filter');
    const overlay = await import('./stores/kml-overlay');
    expect(filter.polygonFilterData()?.features.map((f) => f.properties?.name)).toEqual(['Area A', 'Area B']);
    expect([
      filter.polygonFilterFileName(),
      filter.polygonFilterMode(),
      filter.polygonFilterActive(),
      filter.polygonFilterVisible(),
      filter.polygonFilterLoading(),
    ]).toEqual(['My Maps', 'outside', true, true, false]);
    expect(overlay.kmlData()?.features.length).toBe(21);
    expect([overlay.kmlFileName(), overlay.kmlVisible(), overlay.kmlLoading()]).toEqual(['My Maps', true, false]);
    expect(localStorage.getItem('tpg_polygon_filter_url')).toBe(STORED.tpg_polygon_filter_url);
    expect(localStorage.getItem('tpg_kml_overlay_url')).toBe(STORED.tpg_kml_overlay_url);
  });
});
