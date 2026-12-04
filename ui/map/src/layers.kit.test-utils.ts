// The components, as the kit the cases render (layers.cases.test-utils.tsx).
import { DraggableMarker } from './DraggableMarker';
import { MapProvider } from './MapContext';
import { MapZoomProbe } from './MapZoomProbe';
import * as layers from './layers';
import { ShardedPointLayer } from './layers/ShardedPointLayer';

export const kit = { MapProvider, DraggableMarker, MapZoomProbe, ShardedPointLayer, ...layers };
