// Where the deadzones' layers stack among the page's. Their own marks (the circles, the spokes, the
// touched points, the markers and the pins) lie over everything the page draws, the contours, the
// points, the arcs and the target pins: the touched points are the dataset's own and would vanish
// under its dots, and the pins are what one picks. That used to follow from when the marks happened
// to be added. Now they're added in a place the page makes and writes last among the map's layers
// (Analysis.tsx), so it holds however the layers arrive. The gradient, a wash, stays where the
// deadzones are written: under the points.
//
// On the real layers of @tpg-kit/map and its recording MapLibre, laid out as Analysis lays its map
// out (the equivalence cases draw the map as probes, which have no stacking to show). The radius
// client is stood in for: no deadzone is worked out, the marks' layers are there all the same.
import { BatchedArcLayer, CircleLayer, ContourLayer, createLayerPlace, MapProvider, MarkerLayer, PinLayer, RadiusLayer } from '@tpg-kit/map';
import { render } from '@solidjs/web';
import { createSignal, flush, Show } from 'solid-js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeMap, resetTrace } from '../../../../ui/map/src/fake-maplibre.test-utils';
import { type DeadzoneStyle, DeadzonesLayer } from './Deadzones';

vi.mock('maplibre-gl', () => import('../../../../ui/map/src/fake-maplibre.test-utils'));
vi.mock('./radius-client', () => ({
  computeDeadzones: async () => [],
  computeDistanceField: async () => ({ tileset: 'gradient' }),
  computeDeadzoneRegions: async () => null,
}));
vi.mock('@tpg-kit/import', () => ({ identifyLocationsBatch: async () => new Map() }));
vi.mock('@tpg-kit/shell/settings', () => ({ formatDistance: (km: number) => `${km} km` }));
vi.mock('../stores/polygon-filter', () => ({ applyPolygonFilter: <T,>(points: T[]) => points, polygonFilterActive: () => false }));

/** Everything console.warn and console.error were given during a test: Solid's diagnostics among it. */
let said: string[] = [];
/** The layers count their effects' runs a second (perf's warning at ten): each test gets a second of its own. */
let clock = Date.UTC(2030, 2, 14, 12);

beforeEach(() => {
  said = [];
  resetTrace();
  clock += 100_000;
  vi.useFakeTimers({ now: clock, toFake: ['Date'] });
  vi.spyOn(console, 'warn').mockImplementation((...args: unknown[]) => void said.push(args.map(String).join(' ')));
  vi.spyOn(console, 'error').mockImplementation((...args: unknown[]) => void said.push(args.map(String).join(' ')));
  // jsdom has no 2D canvas and no Path2D: the deadzones draw their dot on one, PinLayer its pin.
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(
    () =>
      ({
        scale() {},
        beginPath() {},
        arc() {},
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
  expect(said).toEqual([]);
});

const pts = [
  { lat: 46.2, lng: 6.14 },
  { lat: 48.86, lng: 2.35 },
  { lat: 52.52, lng: 13.4 },
];
const rings: GeoJSON.FeatureCollection = {
  type: 'FeatureCollection',
  features: [{ type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: [0, 0] } }],
};

/** The recording map, with the view the deadzones read. */
class AnalysisMap extends FakeMap {
  getBounds() {
    return { getWest: () => -30, getEast: () => 50, getSouth: () => 25, getNorth: () => 72 };
  }
}

/** The map's layers as Analysis writes them: a radius, the deadzones, the contours, the points, a pick, the arcs, the target pins, a layer after those, and last the mark of the deadzones' marks. */
function page() {
  const map = new AnalysisMap();
  const marks = createLayerPlace();
  const [ready, setReady] = createSignal(false);
  const [deadzones, setDeadzones] = createSignal(true);
  const [style, setStyle] = createSignal<DeadzoneStyle>('peaks');
  const [picked, setPicked] = createSignal(false);
  const [last, setLast] = createSignal(false);
  const root = document.createElement('div');
  document.body.append(root);
  // biome-ignore lint/suspicious/noExplicitAny: the recording fake stands in for MapLibre's map.
  const value = { map: () => map as any, isReady: ready };
  const dispose = render(
    () => (
      <MapProvider value={value}>
        <Show when={true}>
          <RadiusLayer id="lab-radius-a" tileset="radius" color="#101010" />
        </Show>
        <Show when={deadzones()}>
          <DeadzonesLayer
            points={() => pts}
            style={style}
            count={() => 5}
            scope={() => 'world'}
            landOnly={() => false}
            fromKm={() => 0}
            toKm={() => 100}
            toWorst={() => false}
            opacity={() => 0.5}
            marks={marks}
          />
        </Show>
        <Show when={true}>
          <ContourLayer id="lab-rings" data={rings} />
        </Show>
        <Show when={true}>
          <CircleLayer id="lab-points" points={pts} color="#101010" />
        </Show>
        <Show when={picked()}>
          <MarkerLayer id="lab-active-pt" points={[pts[0]]} color="#101010" />
        </Show>
        <BatchedArcLayer id="lab-top-arcs" arcs={[{ start: pts[0], end: pts[1] }]} />
        <PinLayer id="lab-targets" points={[pts[0]]} color="#101010" />
        <Show when={last()}>
          <MarkerLayer id="lab-last" points={[pts[1]]} color="#101010" />
        </Show>
        {marks.mark}
      </MapProvider>
    ),
    root,
  );
  flush();
  const now = <T,>(set: (v: T) => unknown, v: T) => {
    set(v);
    flush();
  };
  return {
    map,
    load: () => now(setReady, true),
    reloadStyle: () => {
      now(setReady, false);
      map.wipe();
      now(setReady, true);
    },
    turnOffAndOn: () => {
      now(setDeadzones, false);
      now(setDeadzones, true);
    },
    setStyle: (s: DeadzoneStyle) => now(setStyle, s),
    pick: () => now(setPicked, true),
    /** A layer written last among the page's, after the pins, arrives. */
    addLast: () => now(setLast, true),
    unmount: () => {
      dispose();
      flush();
    },
  };
}

/** What the page draws, lowest first: the radius, the contours, the points, the arcs, the target pins. */
const PAGE = [
  'lab-radius-a-fill',
  'lab-radius-a-line',
  'lab-rings-fill',
  'lab-rings-line',
  'lab-rings-label',
  'lab-points-layer',
  'lab-top-arcs-batched-arc-layer',
  'lab-targets-layer',
];
const GEO = ['dz-circle', 'dz-spoke', 'dz-touch'];

describe('the deadzones among the page’s layers', () => {
  it('their marks lie over the contours, the points, the arcs and the pins: at load, after a style reload, turned on later', () => {
    const p = page();
    const stack = [...PAGE, ...GEO, 'dz-marker'];
    p.load();
    expect(p.map.order).toEqual(stack);
    p.reloadStyle();
    expect(p.map.order).toEqual(stack);
    p.turnOffAndOn();
    expect(p.map.order).toEqual(stack);
    p.unmount();
    expect(p.map.order).toEqual([]);
  });

  it('they stay there when the deadzones are drawn another way, and when a layer of the page arrives later', () => {
    const p = page();
    p.load();
    // numbered pins: the markers' layers are taken off and three others added
    p.setStyle('ranked');
    expect(p.map.order).toEqual([...PAGE, ...GEO, 'dz-twin', 'dz-pin', 'dz-pin-label']);
    p.setStyle('circles');
    expect(p.map.order).toEqual([...PAGE, ...GEO, 'dz-marker']);
    // a picked point, written after the points: it goes under the arcs, and so under the marks
    p.pick();
    expect(p.map.order).toEqual([...PAGE.slice(0, 6), 'lab-active-pt-layer', ...PAGE.slice(6), ...GEO, 'dz-marker']);
    // and one written last of all, after the pins: on top of the page's layers, and still under the marks.
    // By when it's added it would lie over them: this is what the marks' place is for.
    p.addLast();
    expect(p.map.order).toEqual([...PAGE.slice(0, 6), 'lab-active-pt-layer', ...PAGE.slice(6), 'lab-last-layer', ...GEO, 'dz-marker']);
    p.unmount();
  });

  it('the gradient stays where the deadzones are written, under the points, and the marks over them', async () => {
    const p = page();
    p.setStyle('gradient');
    p.load();
    await vi.waitFor(() => {
      flush();
      expect(p.map.getLayer('dz-field-relief')).toBeTruthy();
    });
    // a basemap with labels: the gradient is under them, below every layer of the page
    expect(p.map.getLayersOrder()).toEqual(['basemap-background', 'dz-field-relief', 'basemap-labels', ...PAGE, ...GEO, 'dz-marker']);
    p.unmount();
  });

  it('on a basemap without a symbol layer the gradient is still under the points', async () => {
    const p = page();
    p.map.styleLayers = [{ id: 'osm-tiles', type: 'raster' }];
    p.setStyle('gradient');
    p.load();
    await vi.waitFor(() => {
      flush();
      expect(p.map.getLayer('dz-field-relief')).toBeTruthy();
    });
    const order = p.map.getLayersOrder();
    expect(order.indexOf('dz-field-relief')).toBeGreaterThan(order.indexOf('lab-radius-a-line'));
    expect(order.indexOf('dz-field-relief')).toBeLessThan(order.indexOf('lab-rings-fill'));
    expect(order.slice(-4)).toEqual([...GEO, 'dz-marker']);
    p.unmount();
  });
});
