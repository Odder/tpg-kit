// The map in the tracker's cases (Pinpoint's probe, with what the Explorer asks of a
// map besides): a stand-in for <Map> that writes what the page hands it into the DOM (every prop that
// isn't a function or the children, as JSON) and gives its children a map to draw on, ui/map's
// recording MapLibre fake, ready at once, so the layers' sources, layers, paint and listeners go into
// the fake's trace. The map itself is @tpg-kit/map's, with goldens of its own in ui/map (its frame
// and layers goldens); what matters here is what the page asks of it.
//
// The fake map answers the Explorer's camera questions (getBounds, getCenter, getZoom) from a view a
// case sets (moveMap fires moveend), and says a vector source's tiles are in (isSourceLoaded), so the
// submission layer's swap runs when a case sends its tiles' sourcedata. The probe keeps the latest
// props, so a case can do what a person does on the map: click it, pick a right-click menu entry,
// close the menu. The tests make one over @tpg-kit/map's MapContext provider.
import type { JSX } from '@solidjs/web';
import { splitProps } from 'solid-js';
import { FakeMap, type Hit, mouse, trace } from '../../../ui/map/src/fake-maplibre.test-utils';

type Coord = { lat: number; lng: number };
interface MenuEntry {
  label: string;
  action: (coord: Coord) => void;
}
interface ProbeProps {
  children?: JSX.Element;
  onMapClick?: (coord: Coord) => void;
  onContextMenuClose?: () => void;
  contextMenuExtraOptions?: MenuEntry[];
  [prop: string]: unknown;
}
// biome-ignore lint/suspicious/noExplicitAny: the MapContext provider, taken as it is.
type Provider = (props: { value: any; children: JSX.Element }) => JSX.Element;

export interface View {
  centre: Coord;
  zoom: number;
  west: number;
  south: number;
  east: number;
  north: number;
}
const START: View = { centre: { lat: 20, lng: 10 }, zoom: 3, west: -60, south: -30, east: 80, north: 60 };

/** The fake map with a camera of its own. */
export class ExplorerMap extends FakeMap {
  view: View = { ...START };
  getBounds() {
    const v = this.view;
    return { getWest: () => v.west, getSouth: () => v.south, getEast: () => v.east, getNorth: () => v.north };
  }
  getCenter() {
    return { ...this.view.centre };
  }
  override getZoom() {
    return this.view.zoom;
  }
  isSourceLoaded(id: string) {
    return this.sources.has(id);
  }
}

/** The mounted map's props and its fake, while a case runs. */
export const probe: { props: ProbeProps | null; map: ExplorerMap | null } = { props: null, map: null };

const theMap = () => {
  if (!probe.map) throw new Error('no map mounted');
  return probe.map;
};

/** Click the map at a place: the page's onMapClick. */
export function clickMap(coord: Coord): void {
  const fn = probe.props?.onMapClick;
  if (!fn) throw new Error('the map has no onMapClick');
  fn(coord);
}

/** Pick the right-click menu's entry whose label starts with `label`, at a place. */
export function menuAction(label: string, coord: Coord): void {
  const entry = probe.props?.contextMenuExtraOptions?.find((o) => o.label.startsWith(label));
  if (!entry) throw new Error(`no menu entry "${label}"`);
  entry.action(coord);
}

/** Close the point menu, as its × or a click elsewhere does. */
export function closeMenu(): void {
  probe.props?.onContextMenuClose?.();
}

/** Move the camera, then tell the page (moveend). */
export function moveMap(view: Partial<View>): void {
  const m = theMap();
  m.view = { ...m.view, ...view };
  m.fire({ type: 'moveend' });
}

/**
 * The Explorer's submission layer on screen: of its two slots (explorer-submissions-a-layer and -b-), the
 * one whose dots were last shown (circle-opacity above 0; the first slot until a swap).
 */
export function activeDots(): string {
  let active = 'explorer-submissions-a-layer';
  for (const line of trace) {
    const m = /^setPaintProperty (explorer-submissions-[ab]-layer) circle-opacity (\S+)$/.exec(line);
    if (m && Number(m[2]) > 0) active = m[1];
  }
  return active;
}

/** A submission dot under the mouse: a layer event over the slot on screen. */
export function onDot(type: 'click' | 'contextmenu' | 'mousemove', row: number, x = 300, y = 200): void {
  const layer = activeDots();
  const features = [{ id: row, layer: { id: layer }, properties: {} }];
  theMap().emit(type, mouse(x, y, { features }), [{ layer, features }] satisfies Hit[]);
}
/** A right-click on a feature of a layer (BatchedMarkerLayer finds it with queryRenderedFeatures). */
export function rightClick(layer: string, properties: Record<string, unknown>, x = 320, y = 240): void {
  const features = [{ properties, layer: { id: layer } }];
  theMap().emit('contextmenu', mouse(x, y, { features }), [{ layer, features }]);
}
/** The mouse leaves the dots. */
export function offDots(): void {
  const layer = activeDots();
  theMap().emit('mouseleave', mouse(0, 0), [{ layer, features: [] }]);
}

/** A source's tiles are in (MapLibre's sourcedata with a tile). */
export function tilesIn(sourceId: string): void {
  theMap().fire({ type: 'sourcedata', sourceId, tile: {} } as unknown as { type: string });
}

/** The trace lines since the last call (a step logs them). */
let seen = 0;
export function newTrace(): string[] {
  const lines = trace.slice(seen);
  seen = trace.length;
  return lines;
}
export function resetSeen(): void {
  seen = 0;
}

/** Every prop but the children, as JSON (each getter read, so the attribute follows it; functions drop out). */
const json = (props: object) => JSON.stringify(props);

export function makeMapProbe(MapProvider: Provider) {
  return function Map(props: ProbeProps) {
    const [own, rest] = splitProps(props, ['children']);
    const map = new ExplorerMap();
    probe.props = props;
    probe.map = map;
    return (
      <div data-probe="Map" data-props={json(rest)}>
        <MapProvider value={{ map: () => map, isReady: () => true }}>{own.children}</MapProvider>
      </div>
    );
  };
}
