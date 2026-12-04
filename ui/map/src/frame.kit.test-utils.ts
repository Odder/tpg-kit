// The components, as the kit the frame cases render (frame.cases.test-utils.tsx).
import { ContextMenu } from './ContextMenu';
import { InfoPopup } from './InfoPopup';
import { getKmlLayerOption } from './kml-layer-config';
import { Map as MapComponent } from './Map';
import { MapProvider } from './MapContext';
import { LayerIcons, MapDisplayOptions } from './MapDisplayOptions';
import { MapTools } from './MapTools';
import { getPolygonFilterLayerOption } from './polygon-filter-layer-config';
import { RoundsByServer } from './RoundsByServer';
import { MapSettingsProvider } from './settings';

export const kit = {
  Map: MapComponent,
  MapProvider,
  MapSettingsProvider,
  ContextMenu,
  InfoPopup,
  MapDisplayOptions,
  LayerIcons,
  MapTools,
  RoundsByServer,
  kmlOption: getKmlLayerOption,
  polygonOption: getPolygonFilterLayerOption,
};
