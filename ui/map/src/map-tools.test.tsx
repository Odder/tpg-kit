// MapTools' circle placed by a tap that no pointer move came before (a phone has none): the radius
// is the one the tap gives, not one read back from a signal that shows the write a flush later.
import { render } from '@solidjs/web';
import type * as maplibregl from 'maplibre-gl';
import { createSignal, flush } from 'solid-js';
import { expect, it, vi } from 'vitest';
import { FakeMap } from './fake-maplibre.test-utils';
import { MapProvider } from './MapContext';
import { MapTools, type MapToolsApi, type ToolRequest } from './MapTools';
import { createMockMapSettings } from './mock';
import { MapSettingsProvider } from './settings';

vi.mock('maplibre-gl', async () => await import('./fake-maplibre.test-utils'));

it('a circle from the menu, then one tap elsewhere with no pointer move before it: the circle is placed', () => {
  const map = new FakeMap();
  const [request, setRequest] = createSignal<ToolRequest | null>(null);
  let api: MapToolsApi | undefined;
  const { settings } = createMockMapSettings();
  const root = document.body.appendChild(document.createElement('div'));
  const dispose = render(
    () => (
      <MapSettingsProvider settings={settings}>
        <MapProvider value={{ map: () => map as unknown as maplibregl.Map, isReady: () => true }}>
          <MapTools request={request} onActiveChange={() => {}} onReady={(a) => (api = a)} />
        </MapProvider>
      </MapSettingsProvider>
    ),
    root,
  );
  flush();
  setRequest({ tool: 'circle', coord: { lat: 48.85, lng: 2.35 }, id: 1 });
  flush();
  api!.handleClick({ lat: 45.76, lng: 4.83 });
  flush();
  expect(map.order.filter((id) => id.startsWith('tool-circle-1'))).not.toEqual([]);
  dispose();
  flush();
  root.remove();
});
