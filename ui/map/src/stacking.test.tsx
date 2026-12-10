// The layers under a <Map> stack in the order they're written, whatever sits between them: a
// <Show>, a keyed <For>, a <Switch>, a component that returns two layers, an expression, and those
// inside one another. MapLibre stacks by the order layers are added, and Solid runs the layers'
// effects in an order of its own, so each layer names the layer it goes under (src/place.ts).
// Held here: the stack when the map loads, after a style change, and when a branch or a row
// arrives later; that nothing is made more often for it; and what it doesn't do (a row that moves).
// And the fields that belong under the basemap's labels: under them on a basemap that has labels,
// where they're written on one that has none.
import { type JSX, render } from '@solidjs/web';
import type * as maplibregl from 'maplibre-gl';
import { createEffect, createMemo, createSignal, flush, For, Match, onSettled, Show, Switch } from 'solid-js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeMap, maps, resetTrace, trace } from './fake-maplibre.test-utils';
import { createLayerPlace } from './index';
import {
  ArcLayer,
  BatchedArcLayer,
  BatchedCircleLayer,
  BatchedMarkerLayer,
  CircleLayer,
  DistanceFieldLayer,
  GeoJsonAreaLayer,
  MarkerLayer,
  PinLayer,
  RadiusLayer,
} from './layers';
import { type PointLayerApi, ShardedPointLayer } from './layers/ShardedPointLayer';
import { Map as MapComponent } from './Map';
import { MapProvider, useMapContext } from './MapContext';
import { createMockMapSettings } from './mock';
import { MapSettingsProvider } from './settings';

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
  vi.spyOn(console, 'warn').mockImplementation((...args: unknown[]) => void said.push(args.map(String).join(' ')));
  vi.spyOn(console, 'error').mockImplementation((...args: unknown[]) => void said.push(args.map(String).join(' ')));
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  document.body.innerHTML = '';
  expect(said).toEqual([]);
});

const pts = [
  { lat: 1, lng: 2 },
  { lat: 3, lng: 4 },
];
const area: GeoJSON.FeatureCollection = {
  type: 'FeatureCollection',
  features: [{ type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: [0, 0] } }],
};

/** A component that returns two layers. */
function Pair(props: { id: string }) {
  return (
    <>
      <BatchedArcLayer id={`${props.id}1`} arcs={[{ start: pts[0], end: pts[1] }]} />
      <CircleLayer id={`${props.id}2`} points={pts} color="#101010" />
    </>
  );
}

interface State {
  on: boolean;
  late: boolean;
  rows: string[];
}

/** Plain layers, and layers under every kind of control flow, interleaved. */
function layers(state: () => State): JSX.Element {
  return (
    <>
      <MarkerLayer id="a" points={pts} color="#101010" />
      <Show when={state().on}>
        <ArcLayer id="b" start={pts[0]} end={pts[1]} />
      </Show>
      <GeoJsonAreaLayer id="c" data={area} />
      <For each={state().rows}>{(row) => <MarkerLayer id={`d-${row}`} points={pts} color="#101010" />}</For>
      <Pair id="e" />
      <Show when={state().on}>
        <MarkerLayer id="f" points={pts} color="#101010" />
        <For each={state().rows}>
          {(row) => (
            <Show when={row !== 'none'}>
              <ArcLayer id={`g-${row}`} start={pts[0]} end={pts[1]} />
            </Show>
          )}
        </For>
        <Pair id="h" />
        <RadiusLayer id="i" tileset="t" color="#101010" label="1 km" />
      </Show>
      <Switch>
        <Match when={state().on}>
          <BatchedMarkerLayer id="j" markers={[{ id: 'm', point: pts[0], color: '#101010' }]} />
        </Match>
      </Switch>
      <Show when={state().late}>
        <MarkerLayer id="late" points={pts} color="#101010" />
      </Show>
      <BatchedCircleLayer id="z" groups={[{ id: 'g', points: pts, color: '#101010' }]} />
    </>
  );
}

/** Their MapLibre layers, in the order `layers` writes them. */
const written = (s: State): string[] => [
  'a-layer',
  ...(s.on ? ['b-arc-layer'] : []),
  'c-fill',
  'c-line',
  ...s.rows.map((row) => `d-${row}-layer`),
  'e1-batched-arc-layer',
  'e2-layer',
  ...(s.on ? ['f-layer', ...s.rows.map((row) => `g-${row}-arc-layer`), 'h1-batched-arc-layer', 'h2-layer', 'i-fill', 'i-line', 'i-label'] : []),
  ...(s.on ? ['j-batched-marker-layer'] : []),
  ...(s.late ? ['late-layer'] : []),
  'z-batched-circle-layer',
];

const START: State = { on: true, late: false, rows: ['1', '2'] };
/** The sources of the fifteen layer components START shows, sorted. */
const SOURCES = [
  'a-source',
  'b-arc-source',
  'c-source',
  'd-1-source',
  'd-2-source',
  'e1-batched-arc-source',
  'e2-source',
  'f-source',
  'g-1-arc-source',
  'g-2-arc-source',
  'h1-batched-arc-source',
  'h2-source',
  'i-source',
  'j-batched-marker-source',
  'z-batched-circle-source',
];

/** The calls since `from` that start with `start`. */
const since = (from: number, start: string) => trace.slice(from).filter((line) => line.startsWith(start));
const sourcesAdded = (from: number) => since(from, 'addSource ').map((line) => line.split(' ')[1]);

/** `layers` under a real <Map> over the recording MapLibre, loaded. */
async function mountMap(view: () => JSX.Element) {
  // OSM's style is built in the page, so <Map> fetches nothing.
  const { settings } = createMockMapSettings({ storage: { tpg_map_tile_style: 'osm' } });
  const root = document.createElement('div');
  document.body.append(root);
  const dispose = render(
    () => (
      <MapSettingsProvider settings={settings}>
        <MapComponent>{view()}</MapComponent>
      </MapSettingsProvider>
    ),
    root,
  );
  await vi.waitFor(() => expect(maps).toHaveLength(1));
  const map = maps[0];
  expect(map.order).toEqual([]);
  map.fire({ type: 'load' });
  return {
    map,
    root,
    /** A style change, as the projection button makes one: the style replaced, then the map idle. */
    reloadStyle: async () => {
      const from = trace.length;
      root.querySelector<HTMLButtonElement>('button[title^="Switch to "]')?.click();
      await vi.waitFor(() => expect(since(from, 'Map#1.setStyle')).toHaveLength(1));
      expect(map.order).toEqual([]);
      map.fire({ type: 'idle' });
      flush();
    },
    unmount: async () => {
      dispose();
      flush();
      // <Map> takes its map away a microtask after it unmounts.
      await Promise.resolve();
    },
  };
}

describe('the layers under a <Map> stack as they are written', () => {
  it('when the map loads, each made once', async () => {
    const [state] = createSignal(START);
    const { map, unmount } = await mountMap(() => layers(state));
    expect(map.order).toEqual(written(START));
    // one source a layer component, each added once
    expect(sourcesAdded(0).sort()).toEqual(SOURCES);
    expect(since(0, 'addLayer ')).toHaveLength(written(START).length);
    await unmount();
    expect(map.order).toEqual([]);
  });

  it('after a style change, each made once more', async () => {
    const [state] = createSignal(START);
    const { map, reloadStyle, unmount } = await mountMap(() => layers(state));
    const from = trace.length;
    await reloadStyle();
    expect(map.order).toEqual(written(START));
    expect(sourcesAdded(from).sort()).toEqual(SOURCES);
    await unmount();
  });

  it('a branch that turns on later takes its written place, and nothing else is made again', async () => {
    const [state, setState] = createSignal(START);
    const { map, reloadStyle, unmount } = await mountMap(() => layers(state));
    const from = trace.length;
    setState({ ...START, late: true });
    flush();
    expect(map.order).toEqual(written({ ...START, late: true }));
    expect(since(from, 'addLayer ').map((line) => line.replace(/\{.*\}/, '…'))).toEqual(['addLayer … before "z-batched-circle-layer"']);
    expect(sourcesAdded(from)).toEqual(['late-source']);
    expect(since(from, 'source ')).toEqual([]);
    await reloadStyle();
    expect(map.order).toEqual(written({ ...START, late: true }));
    await unmount();
  });

  it('branches turned off and on again come back where they are written', async () => {
    const [state, setState] = createSignal(START);
    const { map, unmount } = await mountMap(() => layers(state));
    setState({ ...START, on: false });
    flush();
    expect(map.order).toEqual(written({ ...START, on: false }));
    const from = trace.length;
    setState(START);
    flush();
    expect(map.order).toEqual(written(START));
    // only what the three branches hold was made: b; f, g-1, g-2, h1, h2, i; j
    expect(sourcesAdded(from).sort()).toEqual([
      'b-arc-source',
      'f-source',
      'g-1-arc-source',
      'g-2-arc-source',
      'h1-batched-arc-source',
      'h2-source',
      'i-source',
      'j-batched-marker-source',
    ]);
    await unmount();
  });

  it('a new row takes its place among the rows; a row that moves keeps its stacking until the style reloads', async () => {
    const [state, setState] = createSignal(START);
    const { map, reloadStyle, unmount } = await mountMap(() => layers(state));
    let from = trace.length;
    setState({ ...START, rows: ['1', '3', '2'] });
    flush();
    expect(map.order).toEqual(written({ ...START, rows: ['1', '3', '2'] }));
    expect(sourcesAdded(from)).toEqual(['d-3-source', 'g-3-arc-source']);

    // The rows swap: a keyed <For> moves them and makes nothing, so MapLibre hears nothing.
    from = trace.length;
    setState({ ...START, rows: ['2', '3', '1'] });
    flush();
    expect(trace.slice(from)).toEqual([]);
    expect(map.order).toEqual(written({ ...START, rows: ['1', '3', '2'] }));

    await reloadStyle();
    expect(map.order).toEqual(written({ ...START, rows: ['2', '3', '1'] }));
    await unmount();
  });

  it('branches and an expression that turn on together, as when a page’s data arrives', async () => {
    const [field, setField] = createSignal<{ lat: number; lng: number }[]>([]);
    const arcs = createMemo(() => field().slice(0, 2));
    const { map, unmount } = await mountMap(() => (
      <>
        <Show when={field().length > 0}>
          <BatchedCircleLayer id="field" groups={[{ id: 'g', points: field(), color: '#101010' }]} />
        </Show>
        {arcs().map((from, i) => (
          <ArcLayer id={`arc-${i}`} start={from} end={pts[0]} />
        ))}
        <Show when={field().length > 0}>
          <MarkerLayer id="target" points={[pts[0]]} color="#101010" />
        </Show>
      </>
    ));
    expect(map.order).toEqual([]);
    setField([pts[1], pts[0]]);
    flush();
    expect(map.order).toEqual(['field-batched-circle-layer', 'arc-0-arc-layer', 'arc-1-arc-layer', 'target-layer']);
    await unmount();
  });
});

describe('the layers under a MapProvider, on a map that is ready as they mount', () => {
  function mount(view: () => JSX.Element, map = new FakeMap()) {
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

  it('stack as they are written', () => {
    const [state, setState] = createSignal(START);
    const { map, unmount } = mount(() => layers(state));
    expect(map.order).toEqual(written(START));
    setState({ on: true, late: true, rows: ['1', '3', '2'] });
    flush();
    expect(map.order).toEqual(written({ on: true, late: true, rows: ['1', '3', '2'] }));
    unmount();
  });

  it('DistanceFieldLayer stays under the basemap’s labels, and no layer goes under it for being written before it', () => {
    const { map, unmount } = mount(() => (
      <>
        <MarkerLayer id="a" points={pts} color="#101010" />
        <DistanceFieldLayer
          id="field"
          tileset="t"
          stops={[
            [0, '#000000'],
            [1, '#ffffff'],
          ]}
        />
      </>
    ));
    expect(map.order).toEqual(['field-relief', 'a-layer']);
    expect(since(0, 'addLayer ').map((line) => line.replace(/\{.*\}/, '…'))).toEqual(['addLayer …', 'addLayer … before "basemap-labels"']);
    unmount();
  });

  it('ShardedPointLayer’s shards go under the layer written after it', () => {
    let api: PointLayerApi | undefined;
    const { map, unmount } = mount(() => (
      <>
        <ShardedPointLayer id="s" ref={(a) => (api = a)} color="#101010" />
        <MarkerLayer id="top" points={pts} color="#101010" />
      </>
    ));
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: () => 'blob:fake', revokeObjectURL: () => undefined }));
    api?.reset({ ids: [1, 2], lat: [1, 2], lng: [3, 4] });
    expect(map.order).toEqual(['s-lyr-0', 'top-layer']);
    unmount();
    vi.unstubAllGlobals();
  });

  it('a tool’s own component that adds its layers through createLayerPlace stands where it is written', () => {
    /** As a tool writes one: it calls the map itself, through the place the package exports. */
    function OwnLayer(props: { id: string }) {
      const { map, isReady } = useMapContext();
      const place = createLayerPlace();
      createEffect(
        () => {
          const m = map();
          return m && isReady() ? { m, id: props.id } : null;
        },
        (next) => {
          if (!next || next.m.getSource(`${next.id}-source`)) return;
          next.m.addSource(`${next.id}-source`, { type: 'geojson', data: area });
          place.add(next.m, { id: `${next.id}-fill`, type: 'fill', source: `${next.id}-source` });
          place.add(next.m, { id: `${next.id}-line`, type: 'line', source: `${next.id}-source` });
        },
      );
      return place.mark;
    }
    const [own, setOwn] = createSignal(false);
    const [late, setLate] = createSignal(false);
    const { map, unmount } = mount(() => (
      <>
        <MarkerLayer id="a" points={pts} color="#101010" />
        <Show when={late()}>
          <MarkerLayer id="late" points={pts} color="#101010" />
        </Show>
        <Show when={own()}>
          <OwnLayer id="own" />
        </Show>
        <MarkerLayer id="z" points={pts} color="#101010" />
      </>
    ));
    expect(map.order).toEqual(['a-layer', 'z-layer']);
    // its two layers go under the layer written after it, together and in the order it adds them
    setOwn(true);
    flush();
    expect(map.order).toEqual(['a-layer', 'own-fill', 'own-line', 'z-layer']);
    // and a layer written before it, arriving after it, goes under it
    setLate(true);
    flush();
    expect(map.order).toEqual(['a-layer', 'late-layer', 'own-fill', 'own-line', 'z-layer']);
    unmount();
  });

  it('two maps on a page with the same layers: each layer finds its place on its own map', () => {
    const one = new FakeMap();
    const two = new FakeMap();
    const view = () => (
      <>
        <MarkerLayer id="a" points={pts} color="#101010" />
        <For each={['1']}>{() => <ArcLayer id="b" start={pts[0]} end={pts[1]} />}</For>
        <MarkerLayer id="c" points={pts} color="#101010" />
      </>
    );
    const root = document.createElement('div');
    document.body.append(root);
    const provide = (map: FakeMap) => ({ map: () => map as unknown as maplibregl.Map, isReady: () => true });
    const dispose = render(
      () => (
        <>
          <MapProvider value={provide(one)}>{view()}</MapProvider>
          <MapProvider value={provide(two)}>{view()}</MapProvider>
        </>
      ),
      root,
    );
    flush();
    expect(one.order).toEqual(['a-layer', 'b-arc-layer', 'c-layer']);
    expect(two.order).toEqual(['a-layer', 'b-arc-layer', 'c-layer']);
    dispose();
    flush();
  });

  it('two maps written in turns, one name on both in other places: a layer of the other map is no place to go under', () => {
    const one = new FakeMap();
    const two = new FakeMap();
    const [late, setLate] = createSignal(false);
    const root = document.createElement('div');
    document.body.append(root);
    const provide = (map: FakeMap) => ({ map: () => map as unknown as maplibregl.Map, isReady: () => true });
    const dispose = render(
      () => (
        <>
          <MapProvider value={provide(one)}>
            <Show when={late()}>
              <MarkerLayer id="p" points={pts} color="#101010" />
            </Show>
          </MapProvider>
          <MapProvider value={provide(two)}>
            <MarkerLayer id="x" points={pts} color="#101010" />
          </MapProvider>
          <MapProvider value={provide(one)}>
            <MarkerLayer id="s" points={pts} color="#101010" />
            <MarkerLayer id="x" points={pts} color="#101010" />
          </MapProvider>
        </>
      ),
      root,
    );
    flush();
    expect(one.order).toEqual(['s-layer', 'x-layer']);
    setLate(true);
    flush();
    // Map two's x is written between p and s, and map one has an x of its own, higher up: p goes
    // under s, the next layer written on its own map.
    expect(one.order).toEqual(['p-layer', 's-layer', 'x-layer']);
    expect(two.order).toEqual(['x-layer']);
    dispose();
    flush();
  });
});

// ─── The fields that belong under the basemap's labels ───

/** A basemap with no symbol layer of its own, as OSM's, OpenTopoMap's and the imagery are. */
const NO_LABELS = [{ id: 'osm-tiles', type: 'raster' }];

/** A tool's own field of two layers, as the Hashed TPG's is: each added through the place, the style's first symbol layer the one to stay under. */
function OwnField(props: { id: string }) {
  const { map, isReady } = useMapContext();
  const place = createLayerPlace();
  const parts = ['wash', 'marks'];
  createEffect(
    () => {
      const m = map();
      return m && isReady() ? { m, id: props.id } : null;
    },
    (next) => {
      if (!next || next.m.getSource(`${next.id}-wash-source`)) return;
      const { m, id } = next;
      const labels = m.getStyle().layers.find((l) => l.type === 'symbol')?.id;
      for (const part of parts) {
        m.addSource(`${id}-${part}-source`, { type: 'raster', tiles: ['field://{z}/{x}/{y}'], tileSize: 256 });
        place.add(m, { id: `${id}-${part}`, type: 'raster', source: `${id}-${part}-source` }, labels);
      }
    },
  );
  onSettled(() => () => {
    const m = map();
    if (!m) return;
    for (const part of parts) {
      if (m.getLayer(`${props.id}-${part}`)) m.removeLayer(`${props.id}-${part}`);
      if (m.getSource(`${props.id}-${part}-source`)) m.removeSource(`${props.id}-${part}-source`);
    }
  });
  return place.mark;
}

describe('a field that belongs under the basemap\u2019s labels', () => {
  beforeEach(() => {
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
  afterEach(() => void vi.unstubAllGlobals());

  /**
   * A page as the tools write theirs: the field first, under a <Show>; the points under another; the
   * arcs and the target pins plain. The pins are a symbol layer, the first of the page's own. The map
   * is there as they mount and ready after, as <Map>'s is.
   */
  function page(field: () => JSX.Element, basemap: { id: string; type: string }[] | null) {
    const map = new FakeMap();
    if (basemap) map.styleLayers = basemap;
    const [ready, setReady] = createSignal(false);
    const [on, setOn] = createSignal(true);
    const [early, setEarly] = createSignal(false);
    const root = document.createElement('div');
    document.body.append(root);
    const value = { map: () => map as unknown as maplibregl.Map, isReady: ready };
    const dispose = render(
      () => (
        <MapProvider value={value}>
          <Show when={early()}>
            <MarkerLayer id="early" points={pts} color="#101010" />
          </Show>
          <Show when={on()}>{field()}</Show>
          <Show when={true}>
            <CircleLayer id="points" points={pts} color="#101010" />
          </Show>
          <BatchedArcLayer id="arcs" arcs={[{ start: pts[0], end: pts[1] }]} />
          <PinLayer id="pins" points={pts} color="#101010" />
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
        now(setOn, false);
        now(setOn, true);
      },
      /** A layer written before the field arrives. */
      addEarly: () => now(setEarly, true),
      unmount: () => {
        dispose();
        flush();
      },
    };
  }
  const PAGE = ['points-layer', 'arcs-batched-arc-layer', 'pins-layer'];

  const fields: [name: string, field: () => JSX.Element, layers: string[]][] = [
    [
      'DistanceFieldLayer',
      () => (
        <DistanceFieldLayer
          id="field"
          tileset="t"
          stops={[
            [0, '#000000'],
            [1, '#ffffff'],
          ]}
        />
      ),
      ['field-relief'],
    ],
    ['a tool\u2019s own field of two layers', () => <OwnField id="field" />, ['field-wash', 'field-marks']],
  ];

  for (const [name, field, layers] of fields) {
    it(`${name}, on a basemap with labels: under the labels, below every layer of the page`, () => {
      const p = page(field, null);
      const stack = ['basemap-background', ...layers, 'basemap-labels', ...PAGE];
      p.load();
      expect(p.map.getLayersOrder()).toEqual(stack);
      p.reloadStyle();
      expect(p.map.getLayersOrder()).toEqual(stack);
      p.turnOffAndOn();
      expect(p.map.getLayersOrder()).toEqual(stack);
      // and a layer written before the field doesn't follow it under the labels
      p.addEarly();
      expect(p.map.getLayersOrder()).toEqual(['basemap-background', ...layers, 'basemap-labels', 'early-layer', ...PAGE]);
      p.unmount();
    });

    it(`${name}, on a basemap without a symbol layer: where it is written, under the points, the arcs and the pins`, () => {
      const p = page(field, NO_LABELS);
      const stack = ['osm-tiles', ...layers, ...PAGE];
      p.load();
      expect(p.map.getLayersOrder()).toEqual(stack);
      p.reloadStyle();
      expect(p.map.getLayersOrder()).toEqual(stack);
      p.turnOffAndOn();
      expect(p.map.getLayersOrder()).toEqual(stack);
      // here the field is one of the page's layers: one written before it goes under it
      p.addEarly();
      expect(p.map.getLayersOrder()).toEqual(['osm-tiles', 'early-layer', ...layers, ...PAGE]);
      p.unmount();
    });
  }

  it('names the layer to stay under only when that is the lower: MapLibre is told the labels, or the page\u2019s next layer', () => {
    const labelled = page(() => <OwnField id="field" />, null);
    labelled.load();
    expect(since(0, 'addLayer {"id":"field-').map((line) => line.replace(/\{.*\}/, '\u2026'))).toEqual([
      'addLayer \u2026 before "basemap-labels"',
      'addLayer \u2026 before "basemap-labels"',
    ]);
    labelled.unmount();
    resetTrace();
    const bare = page(() => <OwnField id="field" />, NO_LABELS);
    bare.load();
    expect(since(0, 'addLayer {"id":"field-').map((line) => line.replace(/\{.*\}/, '\u2026'))).toEqual([
      'addLayer \u2026 before "arcs-batched-arc-layer"',
      'addLayer \u2026 before "arcs-batched-arc-layer"',
    ]);
    bare.unmount();
  });
});
