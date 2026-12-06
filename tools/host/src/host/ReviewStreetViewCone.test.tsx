// The Street View cone calls MapLibre itself (a source, two layers and two HTML markers), so it takes
// its place among @tpg-kit/map's layers with createLayerPlace: its two layers stack where the cone is
// written, however late it turns on, and a layer written before it that arrives after it goes under
// it. Without the place the cone's layers went on top whenever its effect ran. On the real layers
// and ui/map's recording MapLibre, as Review's map is drawn in submissions.equivalence.test.tsx.
import { MapProvider, MarkerLayer } from '@tpg-kit/map';
import { type JSX, render } from '@solidjs/web';
import { createSignal, flush, Show } from 'solid-js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeMap, markers, resetTrace, trace } from '../../../../ui/map/src/fake-maplibre.test-utils';
import { StreetViewCone } from './ReviewStreetViewCone';

vi.mock('maplibre-gl', () => import('../../../../ui/map/src/fake-maplibre.test-utils'));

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

const adds = (from: number) =>
  trace
    .slice(from)
    .filter((line) => line.startsWith('addLayer '))
    .map((line) => line.replace(/\{"id":"([^"]+)".*\}/, '$1'));

describe('the Street View cone among the map’s layers', () => {
  it('turns on later and stands where it is written; a layer written before it goes under it', () => {
    const [cone, setCone] = createSignal(false);
    const [late, setLate] = createSignal(false);
    const { map, unmount } = mount(() => (
      <>
        <MarkerLayer id="entries" points={point} color="#101010" />
        <Show when={late()}>
          <MarkerLayer id="midpoint" points={point} color="#101010" />
        </Show>
        <Show when={cone()}>
          <StreetViewCone coord={point[0]} heading={90} fov={60} />
        </Show>
        <MarkerLayer id="over" points={point} color="#101010" />
      </>
    ));
    expect(map.order).toEqual(['entries-layer', 'over-layer']);

    let from = trace.length;
    setCone(true);
    flush();
    expect(adds(from)).toEqual(['addLayer sv-cone-fill before "over-layer"', 'addLayer sv-cone-line before "over-layer"']);
    expect(map.order).toEqual(['entries-layer', 'sv-cone-fill', 'sv-cone-line', 'over-layer']);
    // the camera and the handle are HTML markers, drawn once the cone is
    expect(markers).toHaveLength(2);

    from = trace.length;
    setLate(true);
    flush();
    expect(adds(from)).toEqual(['addLayer midpoint-layer before "sv-cone-fill"']);
    expect(map.order).toEqual(['entries-layer', 'midpoint-layer', 'sv-cone-fill', 'sv-cone-line', 'over-layer']);

    setCone(false);
    flush();
    expect(map.order).toEqual(['entries-layer', 'midpoint-layer', 'over-layer']);
    unmount();
    expect(map.order).toEqual([]);
  });

  it('written last, as Review writes it, goes on top with the one argument MapLibre always got', () => {
    const { map, unmount } = mount(() => (
      <>
        <MarkerLayer id="focus" points={point} color="#101010" />
        <StreetViewCone coord={point[0]} heading={0} fov={60} rotatable={false} />
      </>
    ));
    expect(adds(0)).toEqual(['addLayer focus-layer', 'addLayer sv-cone-fill', 'addLayer sv-cone-line']);
    expect(map.order).toEqual(['focus-layer', 'sv-cone-fill', 'sv-cone-line']);
    unmount();
  });
});
