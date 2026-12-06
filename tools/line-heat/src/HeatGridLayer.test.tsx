// Where the heat layer stacks among the page's layers: under the basemap's labels on a basemap that
// has labels, and on one without a symbol layer (OSM, Topo, the imagery) where it is written, the
// first of the page's layers, under its arcs. There the style's first symbol layer is one of the
// page's own when it has one (a target's pins), and going under that alone put the heat over the
// lines it should lie under.
//
// On the real layers of @tpg-kit/map and its recording MapLibre: the equivalence cases put probes in
// the map's place, which have no stacking to show.
import { BatchedArcLayer, MapProvider, PinLayer } from '@tpg-kit/map';
import { render } from '@solidjs/web';
import { createSignal, flush, Show } from 'solid-js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeMap, resetTrace, trace } from '../../../ui/map/src/fake-maplibre.test-utils';
import { HeatGridLayer } from './HeatGridLayer';

vi.mock('maplibre-gl', () => import('../../../ui/map/src/fake-maplibre.test-utils'));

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
  // jsdom has no 2D canvas and no Path2D: the heat layer paints its image on one, PinLayer its pin.
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(
    () =>
      ({
        scale() {},
        fill() {},
        stroke() {},
        createImageData: (width: number, height: number) => ({ width, height, data: new Uint8ClampedArray(width * height * 4) }),
        putImageData() {},
        getImageData: (_x: number, _y: number, width: number, height: number) => ({ width, height, data: 'pixels' }),
      }) as never,
  );
  vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockImplementation(() => 'data:image/png;base64,AA==');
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
const GRID = { west: 0, south: 40, step: 1, cols: 2, rows: 2 };

/** The page's layers as LineHeat writes them, the heat first and the lines after it, and a target's pins after those. */
function page(basemap: { id: string; type: string }[] | null) {
  const map = new FakeMap();
  if (basemap) map.styleLayers = basemap;
  const [ready, setReady] = createSignal(false);
  const [heat, setHeat] = createSignal(true);
  const root = document.createElement('div');
  document.body.append(root);
  // biome-ignore lint/suspicious/noExplicitAny: the recording fake stands in for MapLibre's map.
  const value = { map: () => map as any, isReady: ready };
  const dispose = render(
    () => (
      <MapProvider value={value}>
        <Show when={heat()}>
          <HeatGridLayer id="line-heat" grid={GRID} values={new Float32Array(4)} toT={(v) => v} opacity={0.5} version={0} />
        </Show>
        <Show when={true}>
          <BatchedArcLayer id="line-heat-real" arcs={[{ start: pts[0], end: pts[1] }]} />
        </Show>
        <BatchedArcLayer id="line-heat-sample" arcs={[{ start: pts[1], end: pts[0] }]} />
        <PinLayer id="target" points={[pts[0]]} color="#101010" />
      </MapProvider>
    ),
    root,
  );
  flush();
  const now = (set: (v: boolean) => unknown, v: boolean) => {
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
      now(setHeat, false);
      now(setHeat, true);
    },
    unmount: () => {
      dispose();
      flush();
    },
  };
}

const PAGE = ['line-heat-real-batched-arc-layer', 'line-heat-sample-batched-arc-layer', 'target-layer'];
const heatAdds = (from: number) =>
  trace
    .slice(from)
    .filter((line) => line.startsWith('addLayer {"id":"line-heat-raster"'))
    .map((line) => line.replace(/\{"id":"([^"]+)".*\}/, '$1'));

describe('the heat layer among the page’s layers', () => {
  it('on a basemap with labels: under the labels, below every layer of the page', () => {
    const p = page(null);
    const stack = ['basemap-background', 'line-heat-raster', 'basemap-labels', ...PAGE];
    p.load();
    expect(p.map.getLayersOrder()).toEqual(stack);
    expect(heatAdds(0)).toEqual(['addLayer line-heat-raster before "basemap-labels"']);
    p.reloadStyle();
    expect(p.map.getLayersOrder()).toEqual(stack);
    p.turnOffAndOn();
    expect(p.map.getLayersOrder()).toEqual(stack);
    p.unmount();
  });

  it('on a basemap without a symbol layer: where it is written, under the lines and the pins', () => {
    const p = page([{ id: 'osm-tiles', type: 'raster' }]);
    const stack = ['osm-tiles', 'line-heat-raster', ...PAGE];
    p.load();
    expect(p.map.getLayersOrder()).toEqual(stack);
    p.reloadStyle();
    expect(p.map.getLayersOrder()).toEqual(stack);
    const from = trace.length;
    p.turnOffAndOn();
    expect(p.map.getLayersOrder()).toEqual(stack);
    // under the page's lowest layer, not under its first symbol layer (the pins)
    expect(heatAdds(from)).toEqual(['addLayer line-heat-raster before "line-heat-real-batched-arc-layer"']);
    p.unmount();
    expect(p.map.order).toEqual([]);
  });
});
