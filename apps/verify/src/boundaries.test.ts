// The file's boundaries loader (boundaries.ts), each path on a fresh call (targets
// keeps what a draw read, so the equivalence cases reach only the first): the dataset baked into the
// file, read with no request; none, opened from disk: refused, with no request; none, served by a
// site: the dataset relative to the page, ./data/countries-10m.geojson?v=<COUNTRIES_VERSION> in the
// file ('/' here, the tests' base), and its HTTP error.
import { COUNTRIES_VERSION } from '@tpg-kit/targets';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BOUNDARIES_URL, loadBoundaries } from './boundaries';

const COLLECTION = { type: 'FeatureCollection', features: [{ type: 'Feature', properties: { name: 'Synthetica' }, geometry: null }] };

/** A document whose #fairdraw-dataset holds `text` (or has none), at a page with this protocol, and a fetch that logs. */
function page(text: string | null, protocol: string, status = 200) {
  const fetched: string[] = [];
  vi.stubGlobal('document', { getElementById: (id: string) => (id === 'fairdraw-dataset' && text !== null ? { textContent: text } : null) });
  vi.stubGlobal('location', { protocol });
  vi.stubGlobal('fetch', async (url: string) => {
    fetched.push(url);
    return new Response(JSON.stringify(COLLECTION), { status });
  });
  return fetched;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('the boundaries a draw reads', () => {
  it('are the dataset baked into the file, with no request, from disk or not', async () => {
    for (const protocol of ['file:', 'https:']) {
      const fetched = page(JSON.stringify(COLLECTION), protocol);
      expect(await loadBoundaries()).toEqual(COLLECTION);
      expect(fetched).toEqual([]);
    }
  });

  it("are refused, with no request, from disk when the file has none (or a placeholder's null, or not a collection)", async () => {
    for (const text of [null, 'null', '{"type":"Feature"}', 'not json']) {
      const fetched = page(text, 'file:');
      await expect(loadBoundaries()).rejects.toThrow(
        "This draw samples within country boundaries, which are not baked into this file — download the offline verifier from the draw's verify link (it embeds the map data).",
      );
      expect(fetched).toEqual([]);
    }
  });

  it('are fetched relative to the page when a site serves the file without them, at the pinned version', async () => {
    expect(BOUNDARIES_URL).toBe(`/data/countries-10m.geojson?v=${COUNTRIES_VERSION}`);
    const fetched = page('null', 'https:');
    expect(await loadBoundaries()).toEqual(COLLECTION);
    expect(fetched).toEqual([BOUNDARIES_URL]);
    page('null', 'http:', 404);
    await expect(loadBoundaries()).rejects.toThrow('Failed to load country boundaries (404)');
  });
});
