// What a layer made belongs to the id and the map it was made under (src/made.ts):
// - a layer whose id changes is made again under the new one, and nothing of the old id is left;
// - rows of a <For> whose ids come from their index keep their own data and their own clicks when a
//   row goes, comes or they all swap, and stack as they're written;
// - every listener a layer adds comes off when the run that added it ends, so a style reload adds
//   exactly one of each again, and a layer unmounted while the style reloads leaves none behind;
// - the teardown takes down what was made, under the id it was made under.
// And a click runs the handler the layer has when the click comes, not the one it was made with.
import { type JSX, render } from '@solidjs/web';
import type * as maplibregl from 'maplibre-gl';
import { createSignal, flush, For } from 'solid-js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeMap, type Hit, maps, mouse, resetTrace, trace } from './fake-maplibre.test-utils';
import { resetWasm } from './fake-wasm.test-utils';
import {
  ArcLayer,
  BatchedArcLayer,
  BatchedCircleLayer,
  BatchedMarkerLayer,
  CircleLayer,
  ClusteredMarkerLayer,
  HeatmapLayer,
  MarkerLayer,
  PlayerVoronoiLayer,
  RadiusLayer,
  VoronoiLayer,
} from './layers';
import { Map as MapComponent } from './Map';
import { MapProvider } from './MapContext';
import { createMockMapSettings } from './mock';
import { MapSettingsProvider } from './settings';

vi.mock('maplibre-gl', async () => await import('./fake-maplibre.test-utils'));
vi.mock('@tpg-kit/geo-wasm', async () => (await import('./fake-wasm.test-utils')).newGeoWasm());

/** The layers count their effects' runs a second (perf's warning at ten): each test gets a second of its own. */
let clock = Date.UTC(2031, 0, 1);
beforeEach(() => {
  resetTrace();
  resetWasm();
  clock += 100_000;
  vi.useFakeTimers({ now: clock, toFake: ['Date'] });
});
afterEach(() => {
  vi.useRealTimers();
  document.body.innerHTML = '';
});

/** Lets the WASM stand-in load (the Voronoi layers wait for it), and flushes. */
async function settle() {
  for (let i = 0; i < 4; i++) await Promise.resolve();
  flush();
}

function mount(view: () => JSX.Element) {
  const map = new FakeMap();
  const [ready, setReady] = createSignal(true);
  const root = document.body.appendChild(document.createElement('div'));
  const dispose = render(() => <MapProvider value={{ map: () => map as unknown as maplibregl.Map, isReady: ready }}>{view()}</MapProvider>, root);
  flush();
  return {
    map,
    /** A style reload: not ready, the style's sources and layers gone, then ready again. */
    reload: () => {
      setReady(false);
      flush();
      map.wipe();
      setReady(true);
      flush();
    },
    /** The reload's first half: not ready, and the layers gone. */
    stopReady: () => {
      setReady(false);
      flush();
      map.wipe();
    },
    unmount: () => {
      dispose();
      flush();
    },
  };
}

/** Where row `v` is: each row's data carries its own number (10.125 for row 1, 10.25 for row 2…). */
const at = (v: number) => ({ lat: 10 + v / 8, lng: 20 + v / 8 });
const near = (v: number, d: number) => ({ lat: 10 + v / 8 + d, lng: 20 + v / 8 + d });

type Say = (what: string) => void;

/**
 * The click handler as a layer is handed it: the one `click` gives when the layer reads the prop. A
 * layer that kept the handler it was made with calls that one.
 */
const handing = (click?: () => Say | undefined) => {
  const say = click?.();
  return say && (() => say('click'));
};

interface Kind {
  name: string;
  /** The layer, with row `v`'s data and a click handler where it takes one: each read where the layer reads its props. */
  view: (id: () => string, v: () => number, click?: () => Say | undefined) => JSX.Element;
  source: (id: string) => string;
  /** Its MapLibre layers, lowest first. */
  layers: (id: string) => string[];
  /** The call that takes new data to the source. */
  update: 'setData' | 'setTiles';
  /** What row `v`'s data writes into the source (a number of its own, or its tileset). */
  mark: (v: number) => string;
  /** Where a click lands on it, and what it says it was given. */
  hit?: (id: string) => Hit;
}

const fc = (v: number): GeoJSON.FeatureCollection => ({
  type: 'FeatureCollection',
  features: [{ type: 'Feature', properties: { distance: 1 }, geometry: { type: 'Point', coordinates: [at(v).lng, at(v).lat] } }],
});
const feature = (properties: Record<string, unknown>) => ({ properties });

const KINDS: Kind[] = [
  {
    name: 'ArcLayer',
    view: (id, v) => <ArcLayer id={id()} start={at(v())} end={{ lat: 40, lng: 50 }} />,
    source: (id) => `${id}-arc-source`,
    layers: (id) => [`${id}-arc-layer`],
    update: 'setData',
    mark: (v) => `"startLat":${10 + v / 8}`,
  },
  {
    name: 'BatchedArcLayer',
    view: (id, v) => <BatchedArcLayer id={id()} arcs={[{ start: at(v()), end: { lat: 40, lng: 50 }, group: `arcs-${v()}` }]} />,
    source: (id) => `${id}-batched-arc-source`,
    layers: (id) => [`${id}-batched-arc-layer`],
    update: 'setData',
    mark: (v) => `"arcs-${v}"`,
  },
  {
    name: 'BatchedCircleLayer',
    view: (id, v, click) => <BatchedCircleLayer id={id()} groups={[{ id: 'g', points: [at(v())], color: '#101010' }]} onClick={handing(click)} />,
    source: (id) => `${id}-batched-circle-source`,
    layers: (id) => [`${id}-batched-circle-layer`],
    update: 'setData',
    mark: (v) => `[${20 + v / 8},${10 + v / 8}]`,
    hit: (id) => ({ layer: `${id}-batched-circle-layer`, features: [feature({ groupId: 'g', pointIndex: 0 })] }),
  },
  {
    name: 'BatchedMarkerLayer',
    view: (id, v, click) => <BatchedMarkerLayer id={id()} markers={[{ id: 'm', point: at(v()), color: '#101010' }]} onClick={handing(click)} />,
    source: (id) => `${id}-batched-marker-source`,
    layers: (id) => [`${id}-batched-marker-layer`],
    update: 'setData',
    mark: (v) => `[${20 + v / 8},${10 + v / 8}]`,
    hit: (id) => ({ layer: `${id}-batched-marker-layer`, features: [feature({ index: 0 })] }),
  },
  {
    name: 'CircleLayer',
    view: (id, v, click) => <CircleLayer id={id()} points={[at(v())]} color="#101010" onClick={handing(click)} />,
    source: (id) => `${id}-source`,
    layers: (id) => [`${id}-layer`],
    update: 'setData',
    mark: (v) => `[${20 + v / 8},${10 + v / 8}]`,
    hit: (id) => ({ layer: `${id}-layer`, features: [feature({ index: 0 })] }),
  },
  {
    name: 'ClusteredMarkerLayer',
    view: (id, v, click) => <ClusteredMarkerLayer id={id()} points={[at(v())]} color="#101010" onClick={handing(click)} />,
    source: (id) => `${id}-source`,
    layers: (id) => [`${id}-clusters`, `${id}-unclustered`],
    update: 'setData',
    mark: (v) => `[${20 + v / 8},${10 + v / 8}]`,
    hit: (id) => ({ layer: `${id}-unclustered`, features: [feature({ index: 0 })] }),
  },
  {
    name: 'HeatmapLayer',
    view: (id, v) => <HeatmapLayer id={id()} data={fc(v())} minDistance={0} maxDistance={2} />,
    source: (id) => `${id}-source`,
    layers: (id) => [`${id}-fill`],
    update: 'setData',
    mark: (v) => `[${20 + v / 8},${10 + v / 8}]`,
  },
  {
    name: 'MarkerLayer',
    view: (id, v, click) => <MarkerLayer id={id()} points={[at(v())]} color="#101010" onClick={handing(click)} />,
    source: (id) => `${id}-source`,
    layers: (id) => [`${id}-layer`],
    update: 'setData',
    mark: (v) => `[${20 + v / 8},${10 + v / 8}]`,
    hit: (id) => ({ layer: `${id}-layer`, features: [feature({ index: 0 })] }),
  },
  {
    name: 'PlayerVoronoiLayer',
    view: (id, v, click) => (
      <PlayerVoronoiLayer
        id={id()}
        players={[{ id: `p${v()}`, name: 'player-a', color: '#a1a1a1', points: [at(v()), near(v(), 5), near(v(), 10)] }]}
        onCellClick={handing(click)}
      />
    ),
    source: (id) => `${id}-source`,
    layers: (id) => [`${id}-fill`, `${id}-stroke`, `${id}-selected`, `${id}-highlight-fill`, `${id}-highlight-line`],
    update: 'setData',
    mark: (v) => `"playerId":"p${v}"`,
    hit: (id) => ({ layer: `${id}-fill`, features: [feature({ playerId: 'p', pointIndex: 0, index: 0 })] }),
  },
  {
    name: 'VoronoiLayer',
    view: (id, v, click) => <VoronoiLayer id={id()} midpoints={[at(v()), near(v(), 5), near(v(), 10)]} onCellClick={handing(click)} />,
    source: (id) => `${id}-source`,
    layers: (id) => [`${id}-fill`, `${id}-stroke`, `${id}-selected`, `${id}-highlight-fill`, `${id}-highlight-line`],
    update: 'setData',
    // The cells are drawn around each point: the first one's corner is 2° east and 1° north of it.
    mark: (v) => `[${22 + v / 8},${11 + v / 8}]`,
    hit: (id) => ({ layer: `${id}-fill`, features: [feature({ index: 0 })] }),
  },
  {
    name: 'RadiusLayer',
    view: (id, v) => <RadiusLayer id={id()} tileset={`tiles-${v()}`} color="#101010" label="1 km" />,
    source: (id) => `${id}-source`,
    layers: (id) => [`${id}-fill`, `${id}-line`, `${id}-label`],
    update: 'setTiles',
    mark: (v) => `tiles-${v}`,
  },
];

/** The last call that gave `source` its data (made, or updated). */
function dataOf(source: string): string | undefined {
  return trace
    .filter((line) => line.startsWith(`addSource ${source} `) || line.startsWith(`source ${source}.setData `) || line.startsWith(`source ${source}.setTiles `))
    .at(-1);
}

describe('a layer whose id changes after it is made is made again under the new one', () => {
  for (const kind of KINDS)
    it(kind.name, async () => {
      const said: string[] = [];
      const [id, setId] = createSignal('a');
      const [v, setV] = createSignal(1);
      const { map, unmount } = mount(() => kind.view(id, v, kind.hit && (() => (what) => void said.push(what))));
      await settle();
      expect(map.order).toEqual(kind.layers('a'));
      expect([...map.sources.keys()]).toEqual([kind.source('a')]);

      const changed = trace.length;
      setId('b');
      flush();
      // Nothing of a's is left: its source, its layers, its listeners.
      expect(map.order).toEqual(kind.layers('b'));
      expect([...map.sources.keys()]).toEqual([kind.source('b')]);
      expect(map.listeners.filter((l) => l.layer !== null && !l.layer.startsWith('b-'))).toEqual([]);
      expect(dataOf(kind.source('b'))).toContain(kind.mark(1));

      // A change after it reaches the map, under the new id.
      setV(2);
      flush();
      expect(dataOf(kind.source('b'))).toContain(kind.mark(2));
      expect(trace.slice(changed).filter((line) => line.startsWith(`source ${kind.source('a')}.`))).toEqual([]);

      if (kind.hit) {
        map.emit('click', mouse(5, 5), [kind.hit('b')]);
        expect(said).toHaveLength(1);
      }

      // The teardown takes down what was made, under b.
      unmount();
      expect(map.order).toEqual([]);
      expect(map.sources.size).toBe(0);
      expect(map.listeners).toEqual([]);
    });
});

describe('rows of a <For> whose ids come from their index', () => {
  for (const kind of KINDS)
    it(`${kind.name}: each row keeps its own data and clicks when a row goes, one comes first, and they swap`, async () => {
      const said: string[] = [];
      const [rows, setRows] = createSignal([1, 2, 3]);
      const { map, unmount } = mount(() => (
        <For each={rows()}>
          {(v, i) =>
            kind.view(
              () => `row-${i()}`,
              () => v,
              kind.hit && (() => (what) => void said.push(`${v}: ${what}`)),
            )
          }
        </For>
      ));
      await settle();

      const check = (expected: number[]) => {
        const ids = expected.map((_, i) => `row-${i}`);
        // Stacked as they're written, one source each, with that row's data.
        expect(map.order).toEqual(ids.flatMap(kind.layers));
        expect([...map.sources.keys()].sort()).toEqual(ids.map(kind.source).sort());
        expected.forEach((v, i) => void expect(dataOf(kind.source(`row-${i}`))).toContain(kind.mark(v)));
        if (!kind.hit) return;
        // A click on a row's layer is that row's, once.
        expected.forEach((v, i) => {
          said.length = 0;
          map.emit('click', mouse(5, 5), [kind.hit!(`row-${i}`)]);
          expect(said.map((s) => s.split(':')[0])).toEqual([`${v}`]);
        });
      };
      check([1, 2, 3]);

      setRows([2, 3]);
      await settle();
      check([2, 3]);

      setRows([4, 2, 3]);
      await settle();
      check([4, 2, 3]);

      setRows([3, 2, 4]);
      await settle();
      check([3, 2, 4]);

      unmount();
      expect(map.order).toEqual([]);
      expect(map.sources.size).toBe(0);
      expect(map.listeners).toEqual([]);
    });
});

describe('the listeners a layer adds come off when its run ends', () => {
  for (const kind of KINDS.filter((k) => k.hit))
    it(`${kind.name}: two style reloads, then one click, one call; unmounted during a reload, none left`, async () => {
      const said: string[] = [];
      const [on, setOn] = createSignal(true);
      const { map, reload, stopReady, unmount } = mount(() =>
        on()
          ? kind.view(
              () => 'x',
              () => 1,
              () => (what) => void said.push(what),
            )
          : null,
      );
      await settle();
      const before = map.listeners.length;
      reload();
      await settle();
      reload();
      await settle();
      expect(map.listeners).toHaveLength(before);
      map.emit('click', mouse(5, 5), [kind.hit!('x')]);
      expect(said).toHaveLength(1);

      // Unmounted while the style reloads: nothing of it stays on the map.
      stopReady();
      setOn(false);
      flush();
      expect(map.listeners).toEqual([]);
      unmount();
    });

  it('under a real <Map>: two basemap changes, then a click on a marker runs its handler once', async () => {
    const said: string[] = [];
    const { settings } = createMockMapSettings({ storage: { tpg_map_tile_style: 'osm' } });
    const root = document.body.appendChild(document.createElement('div'));
    const dispose = render(
      () => (
        <MapSettingsProvider settings={settings}>
          <MapComponent>
            <MarkerLayer id="m" points={[at(1)]} color="#101010" onClick={(p) => void said.push(`${p.lat}`)} />
          </MapComponent>
        </MapSettingsProvider>
      ),
      root,
    );
    await vi.waitFor(() => expect(maps).toHaveLength(1));
    const map = maps[0];
    map.fire({ type: 'load' });
    flush();
    for (let n = 1; n <= 2; n++) {
      const from = trace.length;
      root.querySelector<HTMLButtonElement>('button[title^="Switch to "]')?.click();
      await vi.waitFor(() => expect(trace.slice(from).filter((line) => line.startsWith('Map#1.setStyle'))).toHaveLength(1));
      map.fire({ type: 'idle' });
      flush();
    }
    expect(map.order).toEqual(['m-layer']);
    map.emit('click', mouse(5, 5), [{ layer: 'm-layer', features: [feature({ index: 0 })] }]);
    expect(said).toEqual(['10.125']);
    dispose();
    flush();
    await Promise.resolve();
  });
});

describe('a click runs the handler the layer has when the click comes, not the one it was made with', () => {
  for (const kind of KINDS.filter((k) => k.hit))
    it(kind.name, async () => {
      const said: string[] = [];
      const [handler, setHandler] = createSignal<{ say: Say }>({ say: () => void said.push('first') });
      const { map, unmount } = mount(() =>
        kind.view(
          () => 'x',
          () => 1,
          () => handler().say,
        ),
      );
      await settle();
      map.emit('click', mouse(5, 5), [kind.hit!('x')]);
      setHandler({ say: () => void said.push('second') });
      flush();
      map.emit('click', mouse(5, 5), [kind.hit!('x')]);
      expect(said).toEqual(['first', 'second']);
      unmount();
    });
});
