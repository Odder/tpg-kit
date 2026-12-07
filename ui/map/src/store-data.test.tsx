// A layer's data from a Solid store: a store array, store items in a plain array, a store-backed
// GeoJSON object, a coordinate in a store. Each layer reads what it uses in its effect's first half
// (or a memo), so: Solid has nothing to say (a store read in the second half warns
// STRICT_READ_UNTRACKED), and an edit made in place through the store's setter reaches MapLibre,
// once. And the other way round: plain data, however big, is not copied or walked for it.
import { type JSX, render } from '@solidjs/web';
import type * as maplibregl from 'maplibre-gl';
import { createEffect, createRoot, createSignal, createStore, flush } from 'solid-js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { allowSolidDiagnostics } from '../../../tooling/vitest/jsdom.test-utils';
import { DraggableMarker } from './DraggableMarker';
import { FakeMap, maps, mouse, resetTrace, trace } from './fake-maplibre.test-utils';
import { MapProvider } from './MapContext';
import { createMockMapSettings } from './mock';
import { MapSettingsProvider } from './settings';
import {
  ArcLayer,
  BatchedArcLayer,
  BatchedCircleLayer,
  BatchedMarkerLayer,
  CircleLayer,
  ClusteredMarkerLayer,
  ContourLayer,
  GeoJsonAreaLayer,
  HeatmapLayer,
  KmlOverlayLayer,
  MarkerLayer,
  PenaltyFillLayer,
  PinLayer,
  RadiusLayer,
} from './layers';

vi.mock('maplibre-gl', async () => await import('./fake-maplibre.test-utils'));

/** Everything console.warn and console.error were given during a test: Solid's diagnostics among it. */
let said: string[] = [];
/** The layers count their effects' runs a second (perf's warning at ten): each test gets a second of its own. */
let clock = Date.UTC(2030, 2, 14, 12);

beforeEach(() => {
  said = [];
  resetTrace();
  clock += 100_000;
  vi.useFakeTimers({ now: clock, toFake: ['Date'] });
  const keep =
    (kind: string) =>
    (...args: unknown[]) =>
      void said.push(`${kind}: ${args.map(String).join(' ')}`);
  vi.spyOn(console, 'warn').mockImplementation(keep('warn'));
  vi.spyOn(console, 'error').mockImplementation(keep('error'));
  // jsdom has no 2D canvas and no Path2D: PinLayer draws its pin with them.
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(
    () =>
      ({
        scale() {},
        fill() {},
        stroke() {},
        getImageData: (_x: number, _y: number, width: number, height: number) => ({ width, height, data: 'pixels' }),
      }) as never,
  );
  vi.stubGlobal('Path2D', class {});
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  document.body.innerHTML = '';
  // No Solid diagnostic at all, and nothing else either.
  expect(said).toEqual([]);
});

/** The layers under a MapProvider over a recording map that is ready. */
function mount(view: () => JSX.Element, map: FakeMap = new FakeMap()) {
  const root = document.createElement('div');
  document.body.append(root);
  const value = { map: () => map as unknown as maplibregl.Map, isReady: () => true };
  const dispose = render(() => <MapProvider value={value}>{view()}</MapProvider>, root);
  flush();
  return {
    map,
    unmount: () => {
      dispose();
      flush();
    },
  };
}

/** The trace's lines since `from` that start with `start`. */
const since = (from: number, start: string) => trace.slice(from).filter((line) => line.startsWith(start));

/** Runs a store write and Solid, and answers the calls it led to that start with `start`. */
function after(write: () => void, start: string): string[] {
  const from = trace.length;
  write();
  flush();
  return since(from, start);
}

const area = (x: number): GeoJSON.FeatureCollection => ({
  type: 'FeatureCollection',
  features: [
    {
      type: 'Feature',
      properties: { color: '#123456', label: 'a', distance: 1, opacity: 0.5 },
      geometry: {
        type: 'Polygon',
        coordinates: [
          [
            [x, 0],
            [x + 1, 0],
            [x + 1, 1],
            [x, 0],
          ],
        ],
      },
    },
  ],
});

describe('what the tests below listen with', () => {
  it('hears Solid when a store is read in the second half of an effect', () => {
    // drawn on purpose: the shared setup fails a test for any other diagnostic
    allowSolidDiagnostics('STRICT_READ_UNTRACKED');
    const [store] = createStore({ list: [{ lat: 1, lng: 2 }] });
    const dispose = createRoot((d) => {
      createEffect(
        () => store.list,
        (list) => void list[0].lat,
      );
      return d;
    });
    flush();
    dispose();
    expect(said.some((line) => line.includes('STRICT_READ_UNTRACKED'))).toBe(true);
    said = [];
  });
});

describe('points from a store', () => {
  const cases: [name: string, layer: (points: () => { lat: number; lng: number }[]) => JSX.Element, source: string][] = [
    ['MarkerLayer', (points) => <MarkerLayer id="p" points={points()} color="#111111" />, 'p-source'],
    ['CircleLayer', (points) => <CircleLayer id="p" points={points()} color="#111111" />, 'p-source'],
    ['PinLayer', (points) => <PinLayer id="p" points={points()} color="#111111" />, 'p-source'],
    ['ClusteredMarkerLayer', (points) => <ClusteredMarkerLayer id="p" points={points()} color="#111111" />, 'p-source'],
  ];

  for (const [name, layer, source] of cases) {
    it(`${name}: a store's array, edited in place and grown`, () => {
      const [store, setStore] = createStore({
        points: [
          { lat: 1, lng: 2 },
          { lat: 3, lng: 4 },
        ],
      });
      const { unmount } = mount(() => layer(() => store.points));
      expect(since(0, `addSource ${source}`)).toHaveLength(1);
      expect(since(0, `addSource ${source}`)[0]).toContain('"coordinates":[4,3]');

      const edited = after(() => setStore((s) => void (s.points[1].lat = 30)), `source ${source}.setData`);
      expect(edited).toHaveLength(1);
      expect(edited[0]).toContain('"coordinates":[4,30]');

      const grown = after(() => setStore((s) => void s.points.push({ lat: 5, lng: 6 })), `source ${source}.setData`);
      expect(grown).toHaveLength(1);
      expect(grown[0]).toContain('"coordinates":[6,5]');
      unmount();
    });

    it(`${name}: store items in a plain array, one edited in place`, () => {
      const [store, setStore] = createStore({
        targets: [
          { id: 'a', coord: { lat: 1, lng: 2 } },
          { id: 'b', coord: { lat: 3, lng: 4 } },
        ],
      });
      const { unmount } = mount(() => layer(() => store.targets.map((t) => t.coord)));
      expect(since(0, `addSource ${source}`)).toHaveLength(1);

      const edited = after(() => setStore((s) => void (s.targets[0].coord.lng = 20)), `source ${source}.setData`);
      expect(edited).toHaveLength(1);
      expect(edited[0]).toContain('"coordinates":[20,1]');
      unmount();
    });
  }

  it('MarkerLayer hands a right-click the caller’s own item', () => {
    const [store] = createStore({
      points: [
        { lat: 1, lng: 2 },
        { lat: 3, lng: 4 },
      ],
    });
    const got: unknown[] = [];
    const { map, unmount } = mount(() => (
      <MarkerLayer id="p" points={store.points} color="#111111" onContextMenu={(point, _pos, index) => got.push(point, index)} />
    ));
    map.emit('contextmenu', mouse(5, 5), [{ layer: 'p-layer', features: [{ properties: { index: 1 } }] }]);
    expect(got).toEqual([store.points[1], 1]);
    expect(got[0]).toBe(store.points[1]);
    unmount();
  });
});

describe('other data from a store', () => {
  it('ArcLayer: its two ends, one edited in place', () => {
    const [store, setStore] = createStore({ a: { lat: 1, lng: 2 }, b: { lat: 3, lng: 4 }, dash: [2, 2] });
    const { unmount } = mount(() => <ArcLayer id="arc" start={store.a} end={store.b} dashArray={store.dash} />);
    expect(since(0, 'addLayer')[0]).toContain('"line-dasharray":[2,2]');
    const edited = after(() => setStore((s) => void (s.a.lat = 10)), 'source arc-arc-source.setData');
    expect(edited).toHaveLength(1);
    expect(edited[0]).toContain('"startLat":10');
    unmount();
  });

  it('RadiusLayer: its tileset, colour and label', () => {
    const [store, setStore] = createStore({ radius: { tileset: 'one', color: '#111111', label: '1 km' } });
    const { unmount } = mount(() => <RadiusLayer id="r" tileset={store.radius.tileset} color={store.radius.color} label={store.radius.label} />);
    expect(since(0, 'addSource r-source')).toHaveLength(1);
    expect(after(() => setStore((s) => void (s.radius.tileset = 'two')), 'source r-source.setTiles')).toHaveLength(1);
    const labelled = after(() => setStore((s) => void (s.radius.label = '2 km')), 'setLayoutProperty r-label text-field');
    expect(labelled).toEqual(['setLayoutProperty r-label text-field "2 km"']);
    unmount();
  });

  it('BatchedMarkerLayer: markers, a point edited in place and one more', () => {
    const [store, setStore] = createStore({
      markers: [
        { id: 'a', point: { lat: 1, lng: 2 }, color: '#111111' },
        { id: 'b', point: { lat: 3, lng: 4 }, color: '#222222' },
      ],
    });
    const { unmount } = mount(() => <BatchedMarkerLayer id="b" markers={store.markers} />);
    const edited = after(() => setStore((s) => void (s.markers[0].point.lat = 10)), 'source b-batched-marker-source.setData');
    expect(edited).toHaveLength(1);
    expect(edited[0]).toContain('"coordinates":[2,10]');
    const grown = after(
      () => setStore((s) => void s.markers.push({ id: 'c', point: { lat: 5, lng: 6 }, color: '#333333' })),
      'source b-batched-marker-source.setData',
    );
    expect(grown).toHaveLength(1);
    expect(grown[0]).toContain('"markerId":"c"');
    unmount();
  });

  it('BatchedCircleLayer: groups, a point edited in place', () => {
    const [store, setStore] = createStore({ groups: [{ id: 'g', color: '#111111', points: [{ lat: 1, lng: 2 }] }] });
    const { unmount } = mount(() => <BatchedCircleLayer id="b" groups={store.groups} />);
    const edited = after(() => setStore((s) => void (s.groups[0].points[0].lat = 10)), 'source b-batched-circle-source.setData');
    expect(edited).toHaveLength(1);
    expect(edited[0]).toContain('"coordinates":[2,10]');
    unmount();
  });

  it('BatchedArcLayer: arcs, an end edited in place', () => {
    const [store, setStore] = createStore({ arcs: [{ start: { lat: 1, lng: 2 }, end: { lat: 3, lng: 4 } }], dash: [1, 2] });
    const { unmount } = mount(() => <BatchedArcLayer id="b" arcs={store.arcs} dashArray={store.dash} resolution={2} />);
    expect(since(0, 'addLayer')[0]).toContain('"line-dasharray":[1,2]');
    expect(after(() => setStore((s) => void (s.arcs[0].end.lat = 30)), 'source b-batched-arc-source.setData')).toHaveLength(1);
    unmount();
  });

  const geojson: [name: string, layer: (data: () => GeoJSON.FeatureCollection) => JSX.Element, source: string][] = [
    ['GeoJsonAreaLayer', (data) => <GeoJsonAreaLayer id="g" data={data()} />, 'g-source'],
    ['HeatmapLayer', (data) => <HeatmapLayer id="g" data={data()} minDistance={0} maxDistance={2} />, 'g-source'],
    ['ContourLayer', (data) => <ContourLayer id="g" data={data()} />, 'g-source'],
    ['KmlOverlayLayer', (data) => <KmlOverlayLayer id="g" data={data()} />, 'g-source'],
    ['PenaltyFillLayer', (data) => <PenaltyFillLayer id="g" features={data().features} />, 'g-source'],
  ];
  for (const [name, layer, source] of geojson) {
    it(`${name}: a store's GeoJSON, a coordinate edited in place`, () => {
      const [store, setStore] = createStore({ area: area(7) });
      const { unmount } = mount(() => layer(() => store.area));
      expect(since(0, `addSource ${source}`)[0]).toContain('[7,0]');
      const edited = after(
        () =>
          setStore((s) => {
            (s.area.features[0].geometry as GeoJSON.Polygon).coordinates[0][0][0] = 9;
          }),
        `source ${source}.setData`,
      );
      expect(edited).toHaveLength(1);
      expect(edited[0]).toContain('[9,0]');
      unmount();
    });
  }

  it('DraggableMarker: a coordinate edited in place moves the marker', () => {
    const [store, setStore] = createStore({ coord: { lat: 1, lng: 2 } });
    const { unmount } = mount(() => <DraggableMarker coord={store.coord} color="#111111" />);
    expect(since(0, 'Marker#1.setLngLat')).toEqual(['Marker#1.setLngLat [2,1]', 'Marker#1.setLngLat [2,1]']);
    expect(after(() => setStore((s) => void (s.coord.lat = 9)), 'Marker#1.setLngLat')).toEqual(['Marker#1.setLngLat [2,9]']);
    unmount();
  });

  it('<Map>: the camera props, each edited in place', async () => {
    const [store, setStore] = createStore({
      center: { lat: 1, lng: 2 },
      bounds: [
        { lat: 10, lng: 20 },
        { lat: 12, lng: 24 },
      ] as [{ lat: number; lng: number }, { lat: number; lng: number }],
      padding: { top: 1, bottom: 2, left: 3, right: 4 },
      fly: { center: { lat: 5, lng: 6 }, zoom: 4 },
    });
    // OSM's style is built in the page, so <Map> fetches nothing.
    const { settings } = createMockMapSettings({ storage: { tpg_map_tile_style: 'osm' } });
    const { Map: MapComponent } = await import('./Map');
    const root = document.createElement('div');
    document.body.append(root);
    const dispose = render(
      () => (
        <MapSettingsProvider settings={settings}>
          <MapComponent center={store.center} flyToBounds={store.bounds} flyToPadding={store.padding} flyTo={store.fly} />
        </MapSettingsProvider>
      ),
      root,
    );
    await vi.waitFor(() => expect(maps).toHaveLength(1));
    const from = trace.length;
    maps[0].fire({ type: 'load' });
    expect(since(from, 'Map#1.fitBounds')).toEqual([
      'Map#1.fitBounds [[20,10],[24,12]] {"padding":{"top":1,"bottom":2,"left":3,"right":4},"maxZoom":10,"duration":800}',
    ]);
    expect(since(from, 'Map#1.flyTo')).toEqual(['Map#1.flyTo {"center":[6,5],"zoom":4,"duration":800}']);

    expect(after(() => setStore((s) => void (s.center.lat = 3)), 'Map#1.setCenter')).toEqual(['Map#1.setCenter [2,3]']);
    expect(after(() => setStore((s) => void (s.bounds[1].lng = 30)), 'Map#1.fitBounds')).toHaveLength(1);
    expect(after(() => setStore((s) => void (s.fly.center.lng = 7)), 'Map#1.flyTo')).toEqual(['Map#1.flyTo {"center":[7,5],"zoom":4,"duration":800}']);
    dispose();
    flush();
    // <Map> takes its map away a microtask after it unmounts.
    await Promise.resolve();
  });
});

// ─── Plain data, 50,000 points: not copied, and walked only as the layer's own building does ───

const N = 50_000;

/** A map whose sources keep what they're given and read none of it (the recording one writes it all out). */
class QuietMap extends FakeMap {
  given: unknown[] = [];
  override addSource(id: string, spec: Record<string, unknown>) {
    this.given.push(spec.data);
    const source = { setData: (data: unknown) => void this.given.push(data) };
    this.sources.set(id, source as never);
    return this;
  }
}

/** `list`, counting every read of one of its items. */
function counted<T>(list: T[]): { list: T[]; reads: () => number } {
  let reads = 0;
  const proxy = new Proxy(list, {
    get(target, key, receiver) {
      if (typeof key === 'string' && key !== 'length' && /^\d+$/.test(key)) reads++;
      return Reflect.get(target, key, receiver);
    },
  });
  return {
    list: proxy,
    reads: () => {
      const n = reads;
      reads = 0;
      return n;
    },
  };
}

const manyPoints = () => Array.from({ length: N }, (_, i) => ({ lat: (i % 170) - 85, lng: (i % 360) - 180 }));

describe('a plain array of 50,000 points', () => {
  // How many times each layer walks the points to build what it gives the map, counted by reads of
  // the array's items (a copy of the array, or a deep read of it, would be one more walk):
  // `made` when it's made, `styled` when only its look changes, `replaced` when the array is another one.
  // The signature the point layers keep samples 100 of the points.
  const SAMPLE = 100;
  const cases: [
    name: string,
    view: (points: () => { lat: number; lng: number }[], look: () => number) => JSX.Element,
    made: number,
    styled: number,
    replaced: number,
  ][] = [
    ['MarkerLayer', (points, look) => <MarkerLayer id="p" points={points()} color="#111111" size={look()} />, N + SAMPLE, SAMPLE, N + SAMPLE],
    ['CircleLayer', (points, look) => <CircleLayer id="p" points={points()} color="#111111" minPixelRadius={look()} />, N + SAMPLE, SAMPLE, N + SAMPLE],
    ['ClusteredMarkerLayer', (points, look) => <ClusteredMarkerLayer id="p" points={points()} color="#111111" size={look()} />, N + SAMPLE, SAMPLE, N + SAMPLE],
    // Its GeoJSON, and the lookup its handlers find a point in: both in memos, which a new look leaves alone.
    [
      'BatchedCircleLayer',
      (points, look) => <BatchedCircleLayer id="p" groups={[{ id: 'g', color: '#111111', points: points() }]} minPixelRadius={look()} />,
      2 * N,
      0,
      2 * N,
    ],
  ];

  for (const [name, view, made, styled, replaced] of cases) {
    it(`${name} walks it only to build its own GeoJSON`, () => {
      const first = counted(manyPoints());
      const second = counted(manyPoints().reverse());
      const [points, setPoints] = createSignal(first.list);
      const [look, setLook] = createSignal(4);
      const map = new QuietMap();
      const { unmount } = mount(() => view(points, look), map);
      expect(map.given).toHaveLength(1);
      expect(first.reads()).toBe(made);

      setLook(5);
      flush();
      expect(first.reads()).toBe(styled);

      const given = map.given.length;
      setPoints(second.list);
      flush();
      expect(map.given).toHaveLength(given + 1);
      expect(second.reads()).toBe(replaced);
      expect(first.reads()).toBe(0);
      unmount();
    });
  }

  it('BatchedMarkerLayer walks its markers only to build its own GeoJSON and lookup', () => {
    const markers = counted(manyPoints().map((point, i) => ({ id: String(i), point, color: '#111111' })));
    const [width, setWidth] = createSignal(2);
    const map = new QuietMap();
    const { unmount } = mount(() => <BatchedMarkerLayer id="p" markers={markers.list} strokeWidth={width()} />, map);
    expect(markers.reads()).toBe(2 * N);
    setWidth(3);
    flush();
    expect(markers.reads()).toBe(0);
    unmount();
  });

  it('HeatmapLayer hands its GeoJSON on as it is', () => {
    const features = counted(
      manyPoints().map((p) => ({ type: 'Feature' as const, properties: { distance: 1 }, geometry: { type: 'Point' as const, coordinates: [p.lng, p.lat] } })),
    );
    const data: GeoJSON.FeatureCollection = { type: 'FeatureCollection', features: features.list };
    const [max, setMax] = createSignal(2);
    const map = new QuietMap();
    const { unmount } = mount(() => <HeatmapLayer id="h" data={data} minDistance={0} maxDistance={max()} />, map);
    setMax(3);
    flush();
    expect(map.given).toEqual([data, data]);
    expect(map.given[0]).toBe(data);
    expect(features.reads()).toBe(0);
    unmount();
  });
});
