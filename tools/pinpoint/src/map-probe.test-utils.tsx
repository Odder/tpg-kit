// The map in Pinpoint's equivalence cases: a stand-in for <Map> that writes what the
// page hands it into the DOM (every prop that isn't a function or the children, as JSON) and gives
// its children a map to draw on: ui/map's recording MapLibre fake (a FakeMap, ready at once), so
// PinpointMapLayers' sources, layers and markers go into the fake's trace. The map itself is
// @tpg-kit/map's, with goldens of its own in ui/map (its frame and layers goldens); what matters
// here is what the page asks of it.
//
// The probe keeps the latest props in `probe`, so a case can do what a person does on the map: click
// it (onMapClick) or pick a right-click menu entry (contextMenuExtraOptions' actions). The
// equivalence test makes one over @tpg-kit/map's MapContext provider.
import type { JSX } from '@solidjs/web';
import { splitProps } from 'solid-js';
import { FakeMap } from './maplibre.test-utils';

type Coord = { lat: number; lng: number };
interface MenuEntry {
  label: string;
  action: (coord: Coord) => void;
}
interface ProbeProps {
  children?: JSX.Element;
  onMapClick?: (coord: Coord) => void;
  contextMenuExtraOptions?: MenuEntry[];
  [prop: string]: unknown;
}
// biome-ignore lint/suspicious/noExplicitAny: the MapContext provider, taken as it is.
type Provider = (props: { value: any; children: JSX.Element }) => JSX.Element;

/** The mounted map's props and its fake, while a case runs. */
export const probe: { props: ProbeProps | null; map: FakeMap | null } = { props: null, map: null };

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

/** Every prop but the children, as JSON (each getter read, so the attribute follows it; functions drop out). */
const json = (props: object) => JSON.stringify(props);

export function makeMapProbe(MapProvider: Provider) {
  return function Map(props: ProbeProps) {
    const [own, rest] = splitProps(props, ['children']);
    const map = new FakeMap();
    probe.props = props;
    probe.map = map;
    return (
      <div data-probe="Map" data-props={json(rest)}>
        <MapProvider value={{ map: () => map, isReady: () => true }}>{own.children}</MapProvider>
      </div>
    );
  };
}
