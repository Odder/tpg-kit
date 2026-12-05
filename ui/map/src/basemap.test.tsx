// <Map> without its basemap: when the basemap's style can't be fetched (offline, or a mock site that
// blocks the basemap's host), <Map> warns once and makes the map without its basemap, an empty style,
// which isn't cached: the next map, or the next style change, tries again.
import { render } from '@solidjs/web';
import { flush } from 'solid-js';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { maps } from './fake-maplibre.test-utils';
import { createMockMapSettings } from './mock';
import { MapSettingsProvider } from './settings';

vi.mock('maplibre-gl', async () => await import('./fake-maplibre.test-utils'));

const DARK = 'https://basemaps.cartocdn.com/gl/dark-matter-gl-style/style.json';
const LIGHT = 'https://basemaps.cartocdn.com/gl/positron-gl-style/style.json';
/** A basemap style as a fetch answers it: two layers of its own. */
const BASEMAP = {
  version: 8,
  sources: {},
  layers: [
    { id: 'carto-background', type: 'background' },
    { id: 'carto-labels', type: 'symbol' },
  ],
};
const EMPTY = { version: 8, sources: {}, layers: [] };

afterEach(() => {
  document.body.innerHTML = '';
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** A <Map> on the default (Dark) style; resolves with the map it made and its dispose. */
async function mountMap() {
  const made: unknown[] = [];
  const { settings } = createMockMapSettings({ onMapCreated: (m) => made.push(m) });
  const { Map: MapComponent } = await import('./Map');
  const root = document.createElement('div');
  document.body.append(root);
  const dispose = render(
    () => (
      <MapSettingsProvider settings={settings}>
        <MapComponent />
      </MapSettingsProvider>
    ),
    root,
  );
  await vi.waitFor(() => expect(made).toHaveLength(1));
  return { map: maps.at(-1)!, dispose };
}

const styleOf = (m: { styleLayers: unknown[] }) => m.styleLayers;

describe('<Map> when the basemap style cannot be loaded', () => {
  it('warns once, makes the map without its basemap, and the next map tries again', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const unhandled: unknown[] = [];
    const onUnhandled = (e: unknown) => unhandled.push(e);
    process.on('unhandledRejection', onUnhandled);
    try {
      const fetch = vi.fn(async (_url: string) => {
        throw new TypeError('Failed to fetch');
      });
      vi.stubGlobal('fetch', fetch);
      const first = await mountMap();
      expect(fetch.mock.calls.map((c) => c[0])).toEqual([DARK]);
      expect(styleOf(first.map)).toEqual(EMPTY.layers);
      expect(warn).toHaveBeenCalledTimes(1);
      expect(String(warn.mock.calls[0][0])).toBe("[map] couldn't load the dark basemap; showing the map without it");
      expect(warn.mock.calls[0][1]).toBeInstanceOf(TypeError);
      first.dispose();

      // the network back: the next map fetches the basemap afresh
      const back = vi.fn(async (_url: string) => ({ json: async () => structuredClone(BASEMAP) }));
      vi.stubGlobal('fetch', back);
      const second = await mountMap();
      expect(back.mock.calls.map((c) => c[0])).toEqual([DARK]);
      expect(styleOf(second.map)).toEqual(BASEMAP.layers);
      second.dispose();

      await new Promise((r) => setTimeout(r, 0));
      expect(warn).toHaveBeenCalledTimes(1);
      expect(error).not.toHaveBeenCalled();
      expect(unhandled).toEqual([]);
    } finally {
      process.off('unhandledRejection', onUnhandled);
    }
  });

  it('a style change whose basemap cannot be fetched: one warning, and the map without it', async () => {
    // Dark is cached by now (the test above); Light has never loaded.
    const fetch = vi.fn(async (url: string) => {
      if (url === DARK) return { json: async () => structuredClone(BASEMAP) };
      throw new TypeError('Failed to fetch');
    });
    vi.stubGlobal('fetch', fetch);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { map, dispose } = await mountMap();
    map.fire({ type: 'load' });
    const button = document.querySelector('button[title="Change map style"]') as HTMLButtonElement;
    button.click();
    flush(); // the menu opens at the flush after the click
    const light = [...document.querySelectorAll('button')].find((b) => b.textContent?.trim() === 'Light') as HTMLButtonElement;
    light.click();
    await vi.waitFor(() => expect(styleOf(map)).toEqual(EMPTY.layers));
    expect(fetch.mock.calls.at(-1)?.[0]).toBe(LIGHT);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0][0])).toBe("[map] couldn't load the light basemap; showing the map without it");
    dispose();
  });
});
