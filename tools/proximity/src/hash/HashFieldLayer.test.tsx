// Where the field's two layers stack among the page's: under the basemap's labels on a basemap that
// has labels, and on one without a symbol layer (OSM, Topo, the imagery) where the field is written,
// the first of the page's layers, under its points, arcs and pins. There the style's first symbol
// layer is the page's own target pins, and going under that alone put the field over the points.
//
// On the real layers of @tpg-kit/map and its recording MapLibre (the equivalence cases draw the map
// as probes, which have no stacking to show); the hash client is stood in for, the field's tiles
// aren't asked for.
import { BatchedArcLayer, CircleLayer, MapProvider, PinLayer } from '@tpg-kit/map';
import { render } from '@solidjs/web';
import { createSignal, flush, Show } from 'solid-js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeMap, resetTrace, trace } from '../../../../ui/map/src/fake-maplibre.test-utils';
import { HashFieldLayer } from './HashFieldLayer';

vi.mock('maplibre-gl', () => import('../../../../ui/map/src/fake-maplibre.test-utils'));
vi.mock('./hash-client', () => ({
  HASH_TILE_SIZE: 256,
  hashFieldMaxZoom: () => 12,
  hashFieldUrls: (spec: { withinKm: number }) => ({
    wash: `tpghash://wash-${spec.withinKm}/{z}/{x}/{y}`,
    marks: `tpghash://marks-${spec.withinKm}/{z}/{x}/{y}`,
  }),
}));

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
  expect(said).toEqual([]);
});

const pts = [
  { lat: 46.2, lng: 6.14 },
  { lat: 48.86, lng: 2.35 },
];

/** The page's layers as HashProximity writes them: the field first, the points, the arcs, the target pins last. */
function page(basemap: { id: string; type: string }[] | null) {
  const map = new FakeMap();
  if (basemap) map.styleLayers = basemap;
  const [ready, setReady] = createSignal(false);
  const [field, setField] = createSignal(true);
  const [withinKm, setWithinKm] = createSignal(1);
  const root = document.createElement('div');
  document.body.append(root);
  // biome-ignore lint/suspicious/noExplicitAny: the recording fake stands in for MapLibre's map.
  const value = { map: () => map as any, isReady: ready };
  const dispose = render(
    () => (
      <MapProvider value={value}>
        <Show when={field()}>
          <HashFieldLayer id="hash-field" targets={[pts[0]]} withinKm={withinKm()} fudgeKm={0} detail={7} opacity={0.5} />
        </Show>
        <Show when={true}>
          <CircleLayer id="hash-points" points={pts} color="#101010" />
        </Show>
        <BatchedArcLayer id="hash-top-arcs" arcs={[{ start: pts[0], end: pts[1] }]} />
        <PinLayer id="hash-targets" points={[pts[0]]} color="#101010" />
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
      now(setField, false);
      now(setField, true);
    },
    /** Other tiles: the recording map's sources keep no maxzoom, so the field takes its layers off and adds them again. */
    rebuild: () => now(setWithinKm, 2),
    unmount: () => {
      dispose();
      flush();
    },
  };
}

const PAGE = ['hash-points-layer', 'hash-top-arcs-batched-arc-layer', 'hash-targets-layer'];
const FIELD = ['hash-field-raster', 'hash-field-marks'];
const fieldAdds = (from: number) =>
  trace
    .slice(from)
    .filter((line) => line.startsWith('addLayer {"id":"hash-field-'))
    .map((line) => line.replace(/\{"id":"([^"]+)".*\}/, '$1'));

describe('the hash field among the page’s layers', () => {
  it('on a basemap with labels: the wash and the marks under the labels, below every layer of the page', () => {
    const p = page(null);
    const stack = ['basemap-background', ...FIELD, 'basemap-labels', ...PAGE];
    p.load();
    expect(p.map.getLayersOrder()).toEqual(stack);
    expect(fieldAdds(0)).toEqual(['addLayer hash-field-raster before "basemap-labels"', 'addLayer hash-field-marks before "basemap-labels"']);
    p.reloadStyle();
    expect(p.map.getLayersOrder()).toEqual(stack);
    p.turnOffAndOn();
    expect(p.map.getLayersOrder()).toEqual(stack);
    p.rebuild();
    expect(p.map.getLayersOrder()).toEqual(stack);
    p.unmount();
  });

  it('on a basemap without a symbol layer: where it is written, under the points, the arcs and the pins', () => {
    const p = page([{ id: 'osm-tiles', type: 'raster' }]);
    const stack = ['osm-tiles', ...FIELD, ...PAGE];
    p.load();
    expect(p.map.getLayersOrder()).toEqual(stack);
    p.reloadStyle();
    expect(p.map.getLayersOrder()).toEqual(stack);
    const from = trace.length;
    p.turnOffAndOn();
    expect(p.map.getLayersOrder()).toEqual(stack);
    // under the page's lowest layer, not under its first symbol layer (the pins)
    expect(fieldAdds(from)).toEqual(['addLayer hash-field-raster before "hash-points-layer"', 'addLayer hash-field-marks before "hash-points-layer"']);
    p.rebuild();
    expect(p.map.getLayersOrder()).toEqual(stack);
    p.unmount();
    expect(p.map.order).toEqual([]);
  });
});
