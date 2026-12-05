// The map in the Games cases (the tracker's probe, cut down to what the Games pages ask of a map): a
// stand-in for <Map> that writes what the page hands it into the DOM (every prop that isn't a function
// or the children, as JSON) and gives its children a map to draw on, ui/map's recording MapLibre fake,
// ready at once, so the layers' sources, layers, paint and listeners (and NumberedMarkers' HTML
// markers) go into the fake's trace. The map itself is @tpg-kit/map's, with goldens of its own in
// ui/map; what matters here is what the page asks of it.
//
// The tests make one over @tpg-kit/map's MapContext provider.
import type { JSX } from '@solidjs/web';
import { splitProps } from 'solid-js';
import { FakeMap, type Hit, mouse, trace } from '../../../ui/map/src/fake-maplibre.test-utils';

// biome-ignore lint/suspicious/noExplicitAny: the MapContext provider, taken as it is.
type Provider = (props: { value: any; children: JSX.Element }) => JSX.Element;

/** The mounted map's fake, while a case runs. */
export const probe: { map: FakeMap | null } = { map: null };

/** A click on a feature of a layer (the batched marker layer finds it with queryRenderedFeatures). */
export function clickFeature(type: 'click' | 'contextmenu', layer: string, properties: Record<string, unknown>, x = 320, y = 240): void {
  if (!probe.map) throw new Error('no map mounted');
  const features = [{ properties, layer: { id: layer } }];
  probe.map.emit(type, mouse(x, y, { features }), [{ layer, features }] satisfies Hit[]);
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
  probe.map = null;
}

/** Every prop but the children, as JSON (each getter read, so the attribute follows it; functions drop out). */
const json = (props: object) => JSON.stringify(props);

export function makeMapProbe(MapProvider: Provider) {
  return function Map(props: { children?: JSX.Element; [prop: string]: unknown }) {
    const [own, rest] = splitProps(props, ['children']);
    const map = new FakeMap();
    probe.map = map;
    return (
      <div data-probe="Map" data-props={json(rest)}>
        <MapProvider value={{ map: () => map, isReady: () => true }}>{own.children}</MapProvider>
      </div>
    );
  };
}
