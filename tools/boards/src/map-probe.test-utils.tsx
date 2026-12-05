// The map in the tabs' cases (the Games pages' probe, with what the board's maps
// ask of a map besides): a stand-in for <Map> that writes what the page hands it into the DOM (every
// prop that isn't a function or the children, as JSON: the camera, the targets, the point menu's
// clickedPoint) and gives its children a map to draw on, ui/map's recording MapLibre fake, ready at
// once, so the layers' sources, layers, paint and listeners and the draggable markers go into the
// fake's trace. The map itself is @tpg-kit/map's, with goldens of its own in ui/map; what matters
// here is what the page asks of it, and what it does with the map's callbacks, which a step calls as
// the map would (a click on the bare map, the point menu closing).
//
// The tests make one over @tpg-kit/map's MapContext provider (boards.mocks.test-utils.ts' mapMock).
import type { JSX } from '@solidjs/web';
import { splitProps } from 'solid-js';
import { FakeMap, type Hit, markers, mouse, resetTrace, trace } from '../../../ui/map/src/fake-maplibre.test-utils';

// biome-ignore lint/suspicious/noExplicitAny: the MapContext provider, taken as it is.
type Provider = (props: { value: any; children: JSX.Element }) => JSX.Element;
type Coordinate = { lat: number; lng: number };

/** The map mounted last, while a case runs: its fake and the props the page gave it. */
export const probe: { map: FakeMap | null; props: Record<string, unknown> | null } = { map: null, props: null };

function mounted(): { map: FakeMap; props: Record<string, unknown> } {
  if (!probe.map || !probe.props) throw new Error('no map mounted');
  return { map: probe.map, props: probe.props };
}

/** A click (or right-click) on a feature of a layer, as MapLibre sends it: the batched layers find it with queryRenderedFeatures. */
export function clickFeature(type: 'click' | 'contextmenu', layer: string, properties: Record<string, unknown>, x = 320, y = 240): void {
  const features = [{ properties, layer: { id: layer } }];
  mounted().map.emit(type, mouse(x, y, { features }), [{ layer, features }] satisfies Hit[]);
}

/** A click on the bare map, away from every point: no layer is hit. */
export function clickBare(type: 'click' | 'contextmenu' = 'click', x = 120, y = 80): void {
  mounted().map.emit(type, mouse(x, y), []);
}

/** The map calls one of the page's callbacks (onMapClick with a place, onContextMenuClose), as <Map> would. */
export function callMap(name: string, ...args: unknown[]): void {
  const fn = mounted().props[name];
  if (typeof fn !== 'function') throw new Error(`the map has no ${name}`);
  fn(...args);
}

/** A draggable marker (by the order they were made) dropped at a place: MapLibre's dragend. */
export function dragMarker(nth: number, to: Coordinate): void {
  const live = markers.filter((m) => m.options.draggable);
  const m = live[nth];
  if (!m?.handlers.dragend) throw new Error(`no draggable marker number ${nth}`);
  m.lngLat = { lng: to.lng, lat: to.lat };
  m.handlers.dragend({});
}

/** The trace lines since the last call (a step logs them). */
let seen = 0;
export function newTrace(): string[] {
  const lines = trace.slice(seen);
  seen = trace.length;
  return lines;
}
/** A fresh trace for a case. */
export function resetProbe(): void {
  resetTrace();
  seen = 0;
  probe.map = null;
  probe.props = null;
}

/** Every prop but the children, as JSON (each getter read, so the attribute follows it; functions drop out). */
const json = (props: object) => JSON.stringify(props);

export function makeMapProbe(MapProvider: Provider) {
  return function Map(props: { children?: JSX.Element; [prop: string]: unknown }) {
    const [own, rest] = splitProps(props, ['children']);
    const map = new FakeMap();
    probe.map = map;
    probe.props = rest;
    return (
      <div data-probe="Map" data-props={json(rest)}>
        <MapProvider value={{ map: () => map, isReady: () => true }}>{own.children}</MapProvider>
      </div>
    );
  };
}
