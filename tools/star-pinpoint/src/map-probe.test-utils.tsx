// The map in Star Pinpoint's equivalence cases: a stand-in for <Map> that writes what
// the page hands it into the DOM (every prop that isn't a function or the children, as JSON) and gives
// its children a map to draw on: ui/map's recording MapLibre fake (a FakeMap, ready at once), so
// SkyMapLayers' sources, layers and markers go into the fake's trace. The map itself is
// @tpg-kit/map's, with goldens of its own in ui/map; here what matters is what the page asks of
// it. The equivalence test makes one over @tpg-kit/map's MapContext provider.
import type { JSX } from '@solidjs/web';
import { splitProps } from 'solid-js';
import { FakeMap } from '../../../ui/map/src/fake-maplibre.test-utils';

// biome-ignore lint/suspicious/noExplicitAny: the MapContext provider, taken as it is.
type Provider = (props: { value: any; children: JSX.Element }) => JSX.Element;

/** Every prop but the children, as JSON (each getter read, so the attribute follows it; functions drop out). */
const json = (props: object) => JSON.stringify(props);

export function makeMapProbe(MapProvider: Provider) {
  return function Map(props: { children?: JSX.Element; [prop: string]: unknown }) {
    const [own, rest] = splitProps(props, ['children']);
    const map = new FakeMap();
    return (
      <div data-probe="Map" data-props={json(rest)}>
        <MapProvider value={{ map: () => map, isReady: () => true }}>{own.children}</MapProvider>
      </div>
    );
  };
}
