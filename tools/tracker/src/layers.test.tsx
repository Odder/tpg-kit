// The tracker's four layers that call MapLibre themselves (the Explorer's submissions and their
// highlight rings, Connections' people and the chain) take their place among @tpg-kit/map's layers
// with createLayerPlace: each stands where it is written, however late it arrives, and a layer
// written before one of them goes under it. Without the place they went on top whenever their effect
// ran. On the real layers and ui/map's recording MapLibre, as the pages' maps are drawn in the
// equivalence tests (there every layer arrives in the written order, so no golden shows a placing).
import { peopleFromList } from '@tpg-kit/connections';
import { MapProvider, MarkerLayer } from '@tpg-kit/map';
import { type JSX, render } from '@solidjs/web';
import { createSignal, flush, Show } from 'solid-js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeMap, resetTrace, trace } from '../../../ui/map/src/fake-maplibre.test-utils';
import { ChainLayer } from './connections/ChainLayer';
import { PeopleLayer } from './connections/PeopleLayer';
import { HighlightLayer } from './explorer/HighlightLayer';
import { SubmissionLayer } from './explorer/SubmissionLayer';

vi.mock('maplibre-gl', () => import('../../../ui/map/src/fake-maplibre.test-utils'));
// The tile client's Worker is tiles.worker.test.ts's: here the layer only asks for a tile URL.
vi.mock('./explorer/tile-client', () => ({
  submissionTileUrl: (version: number) => `tpgexplorer://${version}/{z}/{x}/{y}`,
  setSubmissionPoints: async () => {},
  setSubmissionPaint: async () => {},
}));

/** Everything console.warn and console.error were given during a test: Solid's diagnostics among it. */
let said: string[] = [];

beforeEach(() => {
  said = [];
  resetTrace();
  vi.spyOn(console, 'warn').mockImplementation((...args: unknown[]) => void said.push(args.map(String).join(' ')));
  vi.spyOn(console, 'error').mockImplementation((...args: unknown[]) => void said.push(args.map(String).join(' ')));
});

afterEach(() => {
  vi.restoreAllMocks();
  document.body.innerHTML = '';
  expect(said).toEqual([]);
});

const point = [{ lat: 48.86, lng: 2.35 }];

function mount(view: () => JSX.Element) {
  const map = new FakeMap();
  const root = document.createElement('div');
  document.body.append(root);
  // biome-ignore lint/suspicious/noExplicitAny: the recording fake stands in for MapLibre's map.
  const value = { map: () => map as any, isReady: () => true };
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

/** The addLayer calls since a point in the trace: each layer's id, and the layer it went under. */
const adds = (from: number) =>
  trace
    .slice(from)
    .filter((line) => line.startsWith('addLayer '))
    .map((line) => line.replace(/\{"id":"([^"]+)".*\}/, '$1'));

describe("the Explorer's layers among the map's", () => {
  it('as the page writes them: the two slots, the rings over them, in turn and with the one argument MapLibre always got', () => {
    const { map, unmount } = mount(() => (
      <>
        <SubmissionLayer table={null} paint={null} dense={false} visible />
        <HighlightLayer marks={[]} focus={[]} />
        <MarkerLayer id="target" points={point} color="#101010" />
      </>
    ));
    expect(adds(0)).toEqual([
      'addLayer explorer-submissions-a-layer',
      'addLayer explorer-submissions-b-layer',
      'addLayer explorer-highlight-ring',
      'addLayer explorer-highlight-focus',
      'addLayer target-layer',
    ]);
    expect(map.order).toEqual([
      'explorer-submissions-a-layer',
      'explorer-submissions-b-layer',
      'explorer-highlight-ring',
      'explorer-highlight-focus',
      'target-layer',
    ]);
    unmount();
    expect(map.order).toEqual([]);
  });

  it('the submissions arrive after the rings and go under them; the rings arrive after what is written over them and go under that', () => {
    const [dots, setDots] = createSignal(false);
    const [rings, setRings] = createSignal(false);
    const { map, unmount } = mount(() => (
      <>
        <Show when={dots()}>
          <SubmissionLayer table={null} paint={null} dense={false} visible />
        </Show>
        <Show when={rings()}>
          <HighlightLayer marks={[]} focus={[]} />
        </Show>
        <MarkerLayer id="target" points={point} color="#101010" />
      </>
    ));
    expect(map.order).toEqual(['target-layer']);

    let from = trace.length;
    setRings(true);
    flush();
    expect(adds(from)).toEqual(['addLayer explorer-highlight-ring before "target-layer"', 'addLayer explorer-highlight-focus before "target-layer"']);

    from = trace.length;
    setDots(true);
    flush();
    expect(adds(from)).toEqual([
      'addLayer explorer-submissions-a-layer before "explorer-highlight-ring"',
      'addLayer explorer-submissions-b-layer before "explorer-highlight-ring"',
    ]);
    expect(map.order).toEqual([
      'explorer-submissions-a-layer',
      'explorer-submissions-b-layer',
      'explorer-highlight-ring',
      'explorer-highlight-focus',
      'target-layer',
    ]);

    setRings(false);
    flush();
    expect(map.order).toEqual(['explorer-submissions-a-layer', 'explorer-submissions-b-layer', 'target-layer']);
    unmount();
    expect(map.order).toEqual([]);
  });
});

describe("Connections' layers among the map's", () => {
  const people = peopleFromList([
    { key: 'player-a', name: 'Player-A', points: [{ lat: 48.86, lng: 2.35 }] },
    { key: 'player-b', name: 'Player-B', points: [{ lat: 51.5, lng: -0.13 }] },
  ]);
  const stops = [
    { lat: 48.86, lng: 2.35 },
    { lat: 51.5, lng: -0.13 },
  ];

  it('the chain turns on later and stands where it is written; the people arrive after it and go under what is written after them', () => {
    const [everyone, setEveryone] = createSignal(false);
    const [chain, setChain] = createSignal(false);
    const { map, unmount } = mount(() => (
      <>
        <Show when={everyone()}>
          <PeopleLayer id="connections-people" people={people} color={['#3987e5', '#d95926']} alpha={new Float32Array([1, 1])} radius={5} />
        </Show>
        <MarkerLayer id="hover" points={point} color="#101010" />
        <Show when={chain()}>
          <ChainLayer id="connections-chain" stops={stops} color="#e2e8f0" />
        </Show>
        <MarkerLayer id="over" points={point} color="#101010" />
      </>
    ));
    expect(map.order).toEqual(['hover-layer', 'over-layer']);

    let from = trace.length;
    setChain(true);
    flush();
    expect(adds(from)).toEqual([
      'addLayer connections-chain-arcs before "over-layer"',
      'addLayer connections-chain-stops before "over-layer"',
      'addLayer connections-chain-labels before "over-layer"',
    ]);

    from = trace.length;
    setEveryone(true);
    flush();
    expect(adds(from)).toEqual(['addLayer connections-people-layer before "hover-layer"']);
    expect(map.order).toEqual([
      'connections-people-layer',
      'hover-layer',
      'connections-chain-arcs',
      'connections-chain-stops',
      'connections-chain-labels',
      'over-layer',
    ]);

    setChain(false);
    flush();
    expect(map.order).toEqual(['connections-people-layer', 'hover-layer', 'over-layer']);
    unmount();
    expect(map.order).toEqual([]);
  });
});
