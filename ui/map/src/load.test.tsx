// What <Map> does when its map loads, in order: the camera props and the layers take the map inside
// the load handler (it flushes Solid), and only then does a shared link's view fly in. Without the
// flush they would run a microtask after the handler, and the page's bounds would undo the link.
import { render } from '@solidjs/web';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { maps, trace } from './fake-maplibre.test-utils';
import { createMockMapSettings } from './mock';
import { MapSettingsProvider } from './settings';

vi.mock('maplibre-gl', async () => await import('./fake-maplibre.test-utils'));

afterEach(() => {
  document.body.innerHTML = '';
});

describe('<Map> when its map loads', () => {
  it('applies the camera props and adds the layers before a shared view flies in', async () => {
    const made: unknown[] = [];
    // OSM's style is built in the page, so <Map> fetches nothing.
    const { settings } = createMockMapSettings({
      storage: { tpg_map_tile_style: 'osm', tpg_import_view: JSON.stringify({ lat: 1.5, lng: 2.5, zoom: 7 }) },
      onMapCreated: (m) => made.push(m),
    });
    const { Map: MapComponent } = await import('./Map');
    const { MarkerLayer } = await import('./layers/MarkerLayer');
    const root = document.createElement('div');
    document.body.append(root);
    const dispose = render(
      () => (
        <MapSettingsProvider settings={settings}>
          <MapComponent
            flyToBounds={[
              { lat: 10, lng: 20 },
              { lat: 12, lng: 24 },
            ]}
          >
            <MarkerLayer id="m" points={[{ lat: 1, lng: 2 }]} color="#123456" />
          </MapComponent>
        </MapSettingsProvider>
      ),
      root,
    );
    await vi.waitFor(() => expect(made).toHaveLength(1));
    const map = maps.at(-1)!;
    const from = trace.length;
    map.fire({ type: 'load' });
    // No flush and no await here: all of it has happened by the time the handler returns.
    const calls = trace.slice(from).map((line) => line.split(' ').slice(0, 2).join(' '));
    expect(calls.map((c) => (c.startsWith('addLayer') ? 'addLayer' : c))).toEqual([
      'fire load',
      'Map#1.fitBounds [[20,10],[24,12]]',
      'addSource m-source',
      'addLayer',
      'Map#1.flyTo {"center":[2.5,1.5],"zoom":7,"duration":1500}',
    ]);
    dispose();
  });
});
