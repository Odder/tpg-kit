// @tpg-kit/map: the map components over MapLibre. Site-wide settings come through
// MapSettingsProvider (D46), the map instance through MapProvider/useMapContext,
// and a tool's own state through props. The README says what a site supplies.
//
// The components and layers, with the ones a page imports by their own file.
export { Map } from './Map';
export { MapProvider, useMapContext } from './MapContext';
export { InfoPopup, type PopupData } from './InfoPopup';
export type {
  ClickedCustom,
  ClickedEditorPoint,
  ClickedEntity,
  ClickedMidpoint,
  ClickedMidpointTeam,
  ClickedPoint,
  ClickedReflection,
  ClickedVoronoiCell,
  ContextMenuExtraOption,
  CoordinateStat,
  TargetLabel,
} from './ContextMenu';
export { LayerIcons, type LayerChild, type LayerOption, type LayerSubSetting, MapDisplayOptions, type SettingOption } from './MapDisplayOptions';
export * from './layers';
// For a tool's own component that adds MapLibre layers itself: its place among the layers above.
export { createLayerPlace, type LayerPlace } from './place';
export { DraggableMarker } from './DraggableMarker';
export { MapZoomProbe } from './MapZoomProbe';
export { ShardedPointLayer, type PointLayerApi, type PointPatch, type PointSource } from './layers/ShardedPointLayer';
export { getKmlLayerOption } from './kml-layer-config';
export { getPolygonFilterLayerOption } from './polygon-filter-layer-config';
export { RoundsByServer } from './RoundsByServer';
export type { MapToolsApi, ToolRequest } from './MapTools';
// The settings the map components read (D46).
export {
  type KmlOverlayState,
  type MapSettings,
  MapSettingsProvider,
  type MapStorage,
  type MapTheme,
  type PolygonFilterState,
  useMapSettings,
} from './settings';
