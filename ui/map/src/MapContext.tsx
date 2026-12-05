import type { JSX } from '@solidjs/web';
import { type Accessor, createContext, useContext } from 'solid-js';
import type * as maplibregl from 'maplibre-gl';

interface MapContextValue {
  map: Accessor<maplibregl.Map | null>;
  isReady: Accessor<boolean>;
}

const MapContext = createContext<MapContextValue>();

export function MapProvider(props: { value: MapContextValue; children: JSX.Element }) {
  return <MapContext.Provider value={props.value}>{props.children}</MapContext.Provider>;
}

export function useMapContext() {
  const context = useContext(MapContext);
  if (!context) {
    throw new Error('useMapContext must be used within a MapProvider');
  }
  return context;
}
