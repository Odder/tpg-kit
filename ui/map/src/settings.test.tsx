// MapSettingsProvider and useMapSettings (D46): the nearest provider wins, computations under a
// component find it, it throws without one (naming the provider and the mock), the layers render
// without one (they never ask), and <Map> hands every map to onMapCreated, in a production build too.
import { render } from '@solidjs/web';
import { createEffect, createMemo, createRoot } from 'solid-js';
import { describe, expect, it, vi } from 'vitest';
import { FakeMap } from './fake-maplibre.test-utils';
import { MapProvider } from './MapContext';
import { createMockMapSettings } from './mock';
import { MapSettingsProvider, useMapSettings } from './settings';

vi.mock('maplibre-gl', async () => await import('./fake-maplibre.test-utils'));

const mount = (view: () => unknown) => {
  const root = document.createElement('div');
  document.body.append(root);
  return render(view as () => never, root);
};

describe('MapSettingsProvider and useMapSettings', () => {
  it('gives the nearest provider’s settings, to the component and to computations under it', () => {
    const outer = createMockMapSettings({ unit: 'km' }).settings;
    const inner = createMockMapSettings({ unit: 'miles' }).settings;
    const seen: string[] = [];
    function Probe(props: { name: string }) {
      const { getDistanceUnitLabel } = useMapSettings();
      const label = createMemo(() => `${props.name} ${getDistanceUnitLabel()} ${useMapSettings() === inner}`);
      createEffect(label, (l) => void seen.push(l));
      return null;
    }
    const dispose = mount(() => (
      <MapSettingsProvider settings={outer}>
        <Probe name="outer" />
        <MapSettingsProvider settings={inner}>
          <Probe name="inner" />
        </MapSettingsProvider>
      </MapSettingsProvider>
    ));
    dispose();
    expect(seen).toEqual(['outer km false', 'inner mi true']);
  });

  it('throws without a provider, in a component and outside any', () => {
    // The context has no default (docs/solid.md): the error is Solid's, and carries the context's
    // name, which says what to mount. Outside any owner there's no context to look in at all.
    const message = /<MapSettingsProvider> provides them; .*createMockMapSettings\(\) from @tpg-kit\/map\/mock.* has no provider above this read/;
    expect(() => useMapSettings()).toThrow('Context can only be accessed under a reactive root.');
    function Reader() {
      useMapSettings();
      return null;
    }
    expect(() =>
      createRoot((d) => {
        mount(() => <Reader />);
        d();
      }),
    ).toThrow(message);
  });

  it('isn’t needed by the layers: they render without a provider', async () => {
    const { MarkerLayer, BatchedArcLayer, DraggableMarker } = await import('./index');
    const map = new FakeMap();
    const dispose = mount(() => (
      <MapProvider value={{ map: () => map as never, isReady: () => true }}>
        <MarkerLayer id="m" points={[{ lat: 1, lng: 2 }]} color="#123456" />
        <BatchedArcLayer id="a" arcs={[{ start: { lat: 1, lng: 2 }, end: { lat: 3, lng: 4 } }]} />
        <DraggableMarker coord={{ lat: 1, lng: 2 }} color="#123456" />
      </MapProvider>
    ));
    expect([...map.layers.keys()]).toEqual(['m-layer', 'a-batched-arc-layer']);
    dispose();
  });

  it('has <Map> call onMapCreated in every build, production too: the shell gates its dev handle itself', async () => {
    // <Map> hands every map to onMapCreated, in every build (D46). vitest runs as DEV, so the build
    // is stubbed to production here.
    vi.stubEnv('DEV', false);
    vi.stubEnv('PROD', true);
    vi.stubGlobal('fetch', () => Promise.reject(new Error('no network here')));
    try {
      // @ts-expect-error The test program has no Vite client types; vitest gives import.meta.env at run time.
      expect(import.meta.env.DEV).toBe(false);
      const made: unknown[] = [];
      // OSM's style is built in the page, so <Map> fetches nothing.
      const { settings, control } = createMockMapSettings({ storage: { tpg_map_tile_style: 'osm' }, onMapCreated: (m) => made.push(m) });
      const { Map: MapComponent } = await import('./Map');
      const dispose = mount(() => (
        <MapSettingsProvider settings={settings}>
          <MapComponent />
        </MapSettingsProvider>
      ));
      await vi.waitFor(() => expect(made).toHaveLength(1));
      expect(control.maps()).toEqual(made);
      dispose();
    } finally {
      vi.unstubAllEnvs();
      vi.unstubAllGlobals();
    }
  });
});
