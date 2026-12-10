import type { JSX } from '@solidjs/web';
import { type Accessor, createContext, useContext } from 'solid-js';
import type * as maplibregl from 'maplibre-gl';

interface MapContextValue {
  map: Accessor<maplibregl.Map | null>;
  isReady: Accessor<boolean>;
}

// No default: a read with no <Map> or <MapProvider> above it throws, and Solid's error names this context.
const MapContext = createContext<MapContextValue>(undefined, { name: 'the map: <Map> or <MapProvider> provides it' });

export function MapProvider(props: { value: MapContextValue; children: JSX.Element }) {
  return <MapContext value={props.value}>{props.children}</MapContext>;
}

/** The map a component is under, and whether its style is loaded. It throws with no <Map> or <MapProvider> above. */
export function useMapContext(): MapContextValue {
  return useContext(MapContext);
}
