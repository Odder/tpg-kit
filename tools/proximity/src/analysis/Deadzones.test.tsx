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
//
// Then the layer by itself, with the Worker's answer in the test's hands (`radius.deadzones`): the
// ranked list's fold, which follows the screen until its header is pressed and the press from then on;
// a picked deadzone, let go when the deadzones are drawn another way; and the line the layer's row
// shows while the deadzones are worked out (the model's, which the page reads where the row is).
import { BatchedArcLayer, CircleLayer, ContourLayer, createLayerPlace, MapProvider, MarkerLayer, PinLayer, RadiusLayer } from '@tpg-kit/map';
import { render } from '@solidjs/web';
import type { Point } from '@tpg-kit/geo';
import { createSignal, flush, Show } from 'solid-js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setViewport } from '../../../../tooling/vitest/jsdom.test-utils';
import { FakeMap, resetTrace, trace } from '../../../../ui/map/src/fake-maplibre.test-utils';
import { createDeadzones, type Deadzones, type DeadzoneStyle, DeadzonesLayer } from './Deadzones';
import type { Deadzone } from './radius-client';

vi.mock('maplibre-gl', () => import('../../../../ui/map/src/fake-maplibre.test-utils'));
/** What the radius Worker answers when asked for deadzones: none, unless a test says otherwise. */
const radius = vi.hoisted(() => ({ deadzones: (): Promise<unknown[]> => Promise.resolve([]) }));
vi.mock('./radius-client', () => ({
  computeDeadzones: () => radius.deadzones(),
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
  radius.deadzones = () => Promise.resolve([]);
  setViewport('desktop');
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

/** The recording map, with the view the deadzones read (and the flight to a picked one, which goes nowhere). */
class AnalysisMap extends FakeMap {
  getBounds() {
    return { getWest: () => -30, getEast: () => 50, getSouth: () => 25, getNorth: () => 72 };
  }
  fitBounds() {}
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
  const dispose = render(() => {
    // the model is the page's, made beside its layer row; the layer comes and goes with the switch
    const model = createDeadzones({
      points: () => (deadzones() ? pts : null),
      style,
      count: () => 5,
      scope: () => 'world',
      landOnly: () => false,
      fromKm: () => 0,
      toKm: () => 100,
      toWorst: () => false,
    });
    return (
      <MapProvider value={value}>
        <Show when={true}>
          <RadiusLayer id="lab-radius-a" tileset="radius" color="#101010" />
        </Show>
        <Show when={deadzones()}>
          <DeadzonesLayer deadzones={model} opacity={() => 0.5} marks={marks} />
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
    );
  }, root);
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

/** A deadzone standing by itself (no deeper one it merges into), touching three points. */
const zone = (face: number, lat: number, lng: number, depthKm: number): Deadzone => ({
  face,
  lat,
  lng,
  depthKm,
  saddleKm: 0,
  persistenceKm: depthKm,
  parent: -1,
  touching: [
    [lat + 1, lng],
    [lat - 1, lng],
    [lat, lng + 1],
  ],
});
const ZONES = [zone(11, 40, 10, 300), zone(12, 50, 0, 500), zone(13, 60, 20, 100)];

/** The deadzones by themselves on a loaded map: three points, drawn as `style`, and the model the page would read its row's line from. */
function layer(start: DeadzoneStyle = 'ranked') {
  const map = new AnalysisMap();
  const marks = createLayerPlace();
  const [points, setPoints] = createSignal<Point[] | null>(pts);
  const [style, setStyle] = createSignal<DeadzoneStyle>(start);
  let model!: Deadzones;
  const root = document.createElement('div');
  document.body.append(root);
  // biome-ignore lint/suspicious/noExplicitAny: the recording fake stands in for MapLibre's map.
  const value = { map: () => map as any, isReady: () => true };
  const dispose = render(() => {
    model = createDeadzones({
      points,
      style,
      count: () => 5,
      scope: () => 'world',
      landOnly: () => false,
      fromKm: () => 0,
      toKm: () => 100,
      toWorst: () => false,
    });
    return (
      <MapProvider value={value}>
        <DeadzonesLayer deadzones={model} opacity={() => 0.5} marks={marks} />
        {marks.mark}
      </MapProvider>
    );
  }, root);
  flush();
  const header = () => root.querySelector<HTMLButtonElement>('button[title="Fold the list"], button[title="Show the list"]');
  const rows = () => [...root.querySelectorAll<HTMLButtonElement>('div.overflow-y-auto > button')];
  return {
    /** The row's line as it stands. */
    line: () => model.status(),
    /** Waits for what the Worker was asked, and for the page to show it. */
    answered: async () => {
      await vi.waitFor(() => {
        flush();
        expect(header()).not.toBeNull();
      });
    },
    setStyle: (s: DeadzoneStyle) => {
      setStyle(s);
      flush();
    },
    setPoints: (p: Point[] | null) => {
      setPoints(p);
      flush();
    },
    screen: (kind: 'desktop' | 'phone') => {
      setViewport(kind);
      flush();
    },
    /** The ranked list: 'open' with its rows, 'folded' to its header, or null when there's no list. */
    list: () => (header() ? (rows().length > 0 ? 'open' : 'folded') : null),
    press: () => {
      header()?.click();
      flush();
    },
    rows,
    pick: (n: number) => {
      rows()[n - 1].click();
      flush();
    },
    /** The rows marked as the picked one, by their rank. */
    picked: () =>
      rows()
        .filter((r) => r.classList.contains('bg-white/5'))
        .map((r) => r.querySelector('span.font-mono')?.textContent),
    /** Whether the map draws a picked deadzone's circle: the last data its circles' source was given. */
    focused: () => /"focused":true/.test(trace.filter((l) => l.startsWith('source dz-geo.setData ')).pop() ?? ''),
    unmount: () => {
      dispose();
      flush();
    },
  };
}

describe('the ranked list', () => {
  it('is open on a wide screen and folded on a phone, and follows the screen while its header has not been pressed', async () => {
    radius.deadzones = () => Promise.resolve(ZONES);
    const p = layer();
    await p.answered();
    expect(p.rows().map((r) => r.querySelector('span.font-mono')?.textContent)).toEqual(['1', '2', '3']);
    expect(p.list()).toBe('open');
    p.screen('phone');
    expect(p.list()).toBe('folded');
    p.screen('desktop');
    expect(p.list()).toBe('open');
    p.unmount();
  });

  it('keeps what a press of its header made it, whatever the screen does afterwards', async () => {
    radius.deadzones = () => Promise.resolve(ZONES);
    const p = layer();
    await p.answered();
    p.press();
    expect(p.list()).toBe('folded');
    // across the breakpoint and back: a list that took the screen's word again would be open here
    p.screen('phone');
    p.screen('desktop');
    expect(p.list()).toBe('folded');
    p.press();
    expect(p.list()).toBe('open');
    p.screen('phone');
    expect(p.list()).toBe('open');
    p.unmount();
  });

  it('opened by a press on a phone, stays open on a wide screen and back', async () => {
    setViewport('phone');
    radius.deadzones = () => Promise.resolve(ZONES);
    const p = layer();
    await p.answered();
    expect(p.list()).toBe('folded');
    p.press();
    expect(p.list()).toBe('open');
    p.screen('desktop');
    p.screen('phone');
    expect(p.list()).toBe('open');
    p.unmount();
  });
});

describe('a picked deadzone', () => {
  it('is let go when the deadzones are drawn another way, the points being the same', async () => {
    radius.deadzones = () => Promise.resolve(ZONES);
    const p = layer();
    await p.answered();
    expect(p.focused()).toBe(false);
    p.pick(1);
    expect(p.picked()).toEqual(['1']);
    expect(p.focused()).toBe(true);
    // the circles of the same three deadzones: none of them the picked one's
    p.setStyle('circles');
    expect(p.focused()).toBe(false);
    p.setStyle('ranked');
    expect(p.picked()).toEqual([]);
    expect(p.focused()).toBe(false);
    p.unmount();
  });

  it('is let go when the points change', async () => {
    radius.deadzones = () => Promise.resolve(ZONES);
    const p = layer();
    await p.answered();
    p.pick(2);
    expect(p.picked()).toEqual(['2']);
    p.setPoints([...pts]);
    await p.answered();
    expect(p.picked()).toEqual([]);
    expect(p.focused()).toBe(false);
    p.unmount();
  });
});

describe('the line for the layer’s row', () => {
  it('says the deadzones are being found, from the change of points until the Worker answers', async () => {
    let answer: (zones: Deadzone[]) => void = () => {};
    radius.deadzones = () =>
      new Promise((resolve) => {
        answer = resolve;
      });
    const p = layer();
    expect(p.line()).toBe('Finding deadzones in 3 points…');
    answer(ZONES);
    await p.answered();
    expect(p.line()).toBeNull();
    // new points: the last deadzones stay listed while the next are found, and the row says so
    p.setPoints([...pts, { lat: 41.9, lng: 12.5 }]);
    expect(p.line()).toBe('Finding deadzones in 4 points…');
    expect(p.rows()).toHaveLength(3);
    answer(ZONES.slice(0, 2));
    await vi.waitFor(() => {
      flush();
      expect(p.line()).toBeNull();
    });
    expect(p.rows()).toHaveLength(2);
    p.unmount();
  });
});
