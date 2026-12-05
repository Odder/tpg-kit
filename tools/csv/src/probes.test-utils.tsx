// What stands in for the editor's map and its two pickers in the editor's cases (the tracker's probe,
// cut to what the editor asks of a map):
// - <Map>: writes what the page hands it into the DOM (every prop that isn't a function or the
//   children, as JSON) and gives its children ui/map's recording MapLibre fake, ready at once, so the
//   point layer's sources, layers and data, the draggable marker and the zoom probe go into the fake's
//   trace. The map itself is @tpg-kit/map's, with goldens of its own in ui/map; what matters here
//   is what the editor asks of it. A case can pick a right-click menu entry, open a point's menu, and
//   close it, as a person does;
// - DataSourcePicker ("From a player or community CSV") and UserSearch (the tracker player to link):
//   @tpg-kit/widgets', with goldens of their own in ui/widgets (datasources-goldens). Here each
//   writes its props into the DOM, and a case answers for it (`pickPoints`, `pickPlayer`), as the
//   picker does when someone chooses.
// The tests make the map over @tpg-kit/map's MapContext provider.
import type { JSX } from '@solidjs/web';
import { splitProps } from 'solid-js';
import { FakeMap, markers, mouse, trace } from '../../../ui/map/src/fake-maplibre.test-utils';

type Coord = { lat: number; lng: number };
interface MenuEntry {
  label: string;
  action: (coord: Coord) => void;
}
interface MapProps {
  children?: JSX.Element;
  onContextMenuClose?: () => void;
  onEditPoint?: (index: number) => void;
  onDeletePoint?: (index: number) => void;
  contextMenuExtraOptions?: MenuEntry[];
  [prop: string]: unknown;
}
// biome-ignore lint/suspicious/noExplicitAny: the MapContext provider, taken as it is.
type Provider = (props: { value: any; children: JSX.Element }) => JSX.Element;

/** The fake map, at zoom 4 until the page's zoom probe asks. */
class EditorMap extends FakeMap {
  override getZoom() {
    return 4;
  }
}

/** The mounted map's props and its fake, and the pickers' props, while a case runs. */
export const probe: {
  map: EditorMap | null;
  props: MapProps | null;
  picker: { onDataLoaded: (points: unknown[], source: unknown, name: string) => void } | null;
  search: { onSelect: (user: unknown) => void } | null;
} = { map: null, props: null, picker: null, search: null };

export function resetProbe(): void {
  probe.map = null;
  probe.props = null;
  probe.picker = null;
  probe.search = null;
}

const theMap = () => {
  if (!probe.map) throw new Error('no map mounted');
  return probe.map;
};

/** Pick the map's right-click menu entry whose label starts with `label`, at a place. */
export function menuAction(label: string, coord: Coord): void {
  const entry = probe.props?.contextMenuExtraOptions?.find((o) => o.label.startsWith(label));
  if (!entry) throw new Error(`no menu entry "${label}"`);
  entry.action(coord);
}
/** The point menu's "Edit" / "Delete" for the point at row `index` (the map's popup calls these). */
export function pointMenu(what: 'edit' | 'delete', index: number): void {
  const fn = what === 'edit' ? probe.props?.onEditPoint : probe.props?.onDeletePoint;
  if (!fn) throw new Error(`the map has no ${what} handler`);
  fn(index);
}
/** Close the point menu, as its × or a click elsewhere does. */
export function closeMenu(): void {
  probe.props?.onContextMenuClose?.();
}
/** A mouse event on the editor's dots (the point layer's), on point `id`. */
export function onDot(type: 'click' | 'contextmenu', layer: string, id: number): void {
  const features = [{ id, layer: { id: layer }, properties: {} }];
  theMap().emit(type, mouse(300, 200, { features }), [{ layer, features }]);
}
/** Drag the selected point's marker (the last one made) to a place and let go. */
export function dragMarker(to: Coord): void {
  const m = markers.at(-1);
  if (!m) throw new Error('no marker');
  m.lngLat = { lng: to.lng, lat: to.lat };
  m.handlers.dragend?.({});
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

const json = (props: object) => JSON.stringify(props);

export function makeMapProbe(MapProvider: Provider) {
  return function Map(props: MapProps) {
    const [own, rest] = splitProps(props, ['children']);
    const map = new EditorMap();
    probe.props = props;
    probe.map = map;
    return (
      <div data-probe="Map" data-props={json(rest)}>
        <MapProvider value={{ map: () => map, isReady: () => true }}>{own.children}</MapProvider>
      </div>
    );
  };
}

/** DataSourcePicker: its props in the DOM; `pickPoints` is someone choosing a source. */
export function DataSourcePicker(props: { onDataLoaded: (points: unknown[], source: unknown, name: string) => void; [k: string]: unknown }) {
  probe.picker = props;
  return <div data-probe="DataSourcePicker" data-props={json(props)} />;
}
export function pickPoints(points: unknown[], name: string): void {
  if (!probe.picker) throw new Error('no picker open');
  probe.picker.onDataLoaded(points, { type: 'user' }, name);
}

/** UserSearch: its props in the DOM; `pickPlayer` is someone choosing a player. */
export function UserSearch(props: { onSelect: (user: unknown) => void; [k: string]: unknown }) {
  probe.search = props;
  return <div data-probe="UserSearch" data-props={json(props)} />;
}
export function pickPlayer(user: { discord_id: string; name: string; username: string; pointCount: number }): void {
  if (!probe.search) throw new Error('no player search open');
  probe.search.onSelect(user);
}
