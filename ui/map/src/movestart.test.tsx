// MapLibre fires `movestart` inside setCenter, fitBounds and the like, so <Map>'s handler for it (which
// closes the context menu) also runs inside the effects that move the camera, in their second half.
// A signal read there draws Solid's [STRICT_READ_UNTRACKED] in development, on every page whose map
// is moved by a prop: the handler asks the menu's plain value. The recording MapLibre fires nothing
// by itself, so the test fires movestart from an effect's second half, as the real one does.
import { render } from '@solidjs/web';
import { createEffect, createSignal, flush } from 'solid-js';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { maps, mouse, resetTrace } from './fake-maplibre.test-utils';
import { Map as MapComponent } from './Map';
import { createMockMapSettings } from './mock';
import { MapSettingsProvider } from './settings';

vi.mock('maplibre-gl', async () => await import('./fake-maplibre.test-utils'));

/** Everything console.warn and console.error were given during a test: Solid's diagnostics among it. */
let said: string[] = [];
beforeEach(() => {
  said = [];
  resetTrace();
  vi.spyOn(console, 'warn').mockImplementation((...args: unknown[]) => void said.push(args.map(String).join(' ')));
  vi.spyOn(console, 'error').mockImplementation((...args: unknown[]) => void said.push(args.map(String).join(' ')));
});
afterEach(() => {
  vi.restoreAllMocks();
  document.body.innerHTML = '';
});

it('a move started from inside an effect closes the open menu, tells the page, and draws no diagnostic', async () => {
  // OSM's style is built in the page, so <Map> fetches nothing.
  const { settings } = createMockMapSettings({ storage: { tpg_map_tile_style: 'osm' } });
  const closed = vi.fn();
  const [moves, setMoves] = createSignal(0);
  const root = document.createElement('div');
  document.body.append(root);
  const dispose = render(() => {
    // A camera move as <Map>'s own effects make one: from an effect's second half.
    createEffect(moves, (n) => {
      if (n > 0) maps[0].fire({ type: 'movestart' });
    });
    return (
      <MapSettingsProvider settings={settings}>
        <MapComponent onContextMenuClose={closed} />
      </MapSettingsProvider>
    );
  }, root);
  await vi.waitFor(() => expect(maps).toHaveLength(1));
  const map = maps[0];
  map.fire({ type: 'load' });
  flush();

  // With no menu open, a move closes nothing.
  setMoves(1);
  flush();
  expect(closed).not.toHaveBeenCalled();

  // A right-click opens the menu, and the next move closes it.
  map.emit('contextmenu', mouse(404, 200), []);
  setMoves(2);
  flush();
  expect(closed).toHaveBeenCalledTimes(1);

  // Solid said nothing (the menu's own look-up of the place has no geocoder here, and says so).
  expect(said.filter((line) => /^\[[A-Z_]{8,}\]/.test(line))).toEqual([]);
  dispose();
});
