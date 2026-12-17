// The site-wide settings the map components read (D46). One object, `MapSettings`, that the shell
// builds and provides through <MapSettingsProvider>; a component reads it with `useMapSettings()`,
// never a store. (The map instance itself is MapContext's: MapProvider and useMapContext.)
//
// Each member has the name and signature of the shell's settings export it comes from (ui/shell's
// settings/settings.ts), so a component destructures what it reads, e.g.
//
//   const { settings, mapTheme, formatDistance } = useMapSettings();
//
// The shell fills it from the same functions it gives the widgets' Services.settings. Reactive
// members are Solid accessors, or functions that read one, so a memo or JSX that calls them re-runs
// when they change.
//
// Call `useMapSettings()` at a component's setup and destructure: an event handler has no owner to
// find the context through. Without a provider it throws. The layers, DraggableMarker, MapZoomProbe
// and RoundsByServer never call it, so they render without one.
//
// A tool's own map state (the KML overlay, the polygon filter) isn't here: it comes in as an
// argument (getKmlLayerOption(kml), getPolygonFilterLayerOption(filter)).
import type * as maplibregl from 'maplibre-gl';
import type { JSX } from '@solidjs/web';
import { type Accessor, createContext, useContext } from 'solid-js';

export interface MapSettings {
  /** The user's settings. The map reads one field: the "Copy TPG string" template (ContextMenu). */
  settings: Accessor<{ tpgCopyTemplate: string }>;
  /** The map's point colours and sizes: ContextMenu's A and B dots and badges. */
  mapTheme: Accessor<MapTheme>;
  /** Reactive. A distance in the user's unit and precision. ContextMenu, MapTools, InfoPopup. */
  formatDistance(km: number, options?: { decimals?: number }): string;
  /** Reactive. km → the user's unit. MapTools, MapDisplayOptions. */
  convertDistance(km: number): number;
  /** Reactive. A value typed in the user's unit → km. */
  kmFromDisplay(value: number): number;
  /** Reactive. The user's unit's short label. */
  getDistanceUnitLabel(): string;
  /**
   * Where <Map> remembers the projection, the tile style and the labels, and reads a shared link's
   * view: `tpg_map_projection`, `tpg_map_tile_style`, `tpg_map_labels` and `tpg_import_view`.
   * The shell passes `localStorage`.
   */
  storage: MapStorage;
  /** Called with each map <Map> makes. The shell sets its dev handle here (`window.__tpgMap`, in dev). */
  onMapCreated?(map: maplibregl.Map): void;
}

/** The widgets' Services.settings.mapTheme is this type. */
export interface MapTheme {
  targetColor: string;
  colorA: string;
  colorADerived: string;
  colorB: string;
  colorBDerived: string;
  colorABDerived: string;
  pointSize: number;
  targetSize: number;
  highlightSize: number;
  pointBorders: boolean;
  targetBorders: boolean;
  highlightBorders: boolean;
}

/** `localStorage`'s three methods <Map> uses. */
export interface MapStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

/** The KML overlay's state, as stores/kml-overlay.ts exported it (:4-71): what getKmlLayerOption(kml) reads. */
export interface KmlOverlayState {
  kmlData: Accessor<GeoJSON.FeatureCollection | null>;
  kmlFileName: Accessor<string | null>;
  kmlVisible: Accessor<boolean>;
  kmlLoading: Accessor<boolean>;
  setKmlVisible(visible: boolean): void;
  /** Opens a file picker and loads the file. */
  promptKmlUpload(): void;
  clearKml(): void;
  loadFromMyMapsUrl(url: string): Promise<void>;
  isMyMapsUrl(url: string): boolean;
}

/** The polygon filter's state, as stores/polygon-filter.ts exported it: what getPolygonFilterLayerOption(filter) reads. */
export interface PolygonFilterState {
  polygonFilterData: Accessor<GeoJSON.FeatureCollection | null>;
  polygonFilterFileName: Accessor<string | null>;
  polygonFilterVisible: Accessor<boolean>;
  setPolygonFilterVisible(visible: boolean): void;
  polygonFilterLoading: Accessor<boolean>;
  polygonFilterActive: Accessor<boolean>;
  /** Opens a file picker and loads the file. */
  promptPolygonFilterUpload(): void;
  clearPolygonFilter(): void;
}

// No default: a read with no provider above it throws, and Solid's error carries this name, which
// says what to mount.
const MapSettingsContext = createContext<MapSettings>(undefined, {
  name: "@tpg-kit/map's settings: the shell's <MapSettingsProvider> provides them; tests and the gallery use createMockMapSettings() from @tpg-kit/map/mock",
});

/** Provides the site's map settings to everything under it. */
export function MapSettingsProvider(props: { settings: MapSettings; children: JSX.Element }): JSX.Element {
  return <MapSettingsContext value={props.settings}>{props.children}</MapSettingsContext>;
}

/** The site's map settings. Call it at a component's setup; it throws without a provider. */
export function useMapSettings(): MapSettings {
  return useContext(MapSettingsContext);
}
