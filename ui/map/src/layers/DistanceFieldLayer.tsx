import type * as maplibregl from 'maplibre-gl';
import { createEffect, onCleanup } from 'solid-js';
import { useMapContext } from '../MapContext';
import { radiusFieldUrl } from '@tpg-kit/maplibre/radius';
import { FIELD_ENCODING, FIELD_TILE_MAXZOOM, FIELD_TILE_SIZE } from '@tpg-kit/geo';

interface DistanceFieldLayerProps {
  id: string;
  /** From computeDistanceField — the worker renders its tiles. */
  tileset: string;
  /** [km, colour] stops, ascending; past either end the end colour holds. */
  stops: [number, string][];
  opacity?: number;
}

/**
 * A distance field ("how far is the nearest point, everywhere") coloured on
 * the GPU: the worker draws exact distances into elevation tiles, a
 * colour-relief layer maps them through `stops`. New stops are a restyle,
 * not a recompute. Sits under the basemap's labels.
 */
export function DistanceFieldLayer(props: DistanceFieldLayerProps) {
  const { map, isReady } = useMapContext();
  const sourceId = `${props.id}-source`;
  const layerId = `${props.id}-relief`;

  const color = (): maplibregl.ExpressionSpecification => ['interpolate', ['linear'], ['elevation'], ...props.stops.flatMap(([km, c]) => [km, c])];

  createEffect(() => {
    const m = map();
    if (!m || !isReady()) return;
    const url = radiusFieldUrl(props.tileset);
    const paint = { 'color-relief-color': color(), 'color-relief-opacity': props.opacity ?? 1 };

    const source = m.getSource(sourceId) as maplibregl.RasterDEMTileSource | undefined;
    if (source) {
      if (source.tiles?.[0] !== url) source.setTiles([url]);
      m.setPaintProperty(layerId, 'color-relief-color', paint['color-relief-color']);
      m.setPaintProperty(layerId, 'color-relief-opacity', paint['color-relief-opacity']);
      return;
    }

    m.addSource(sourceId, {
      type: 'raster-dem',
      tiles: [url],
      tileSize: FIELD_TILE_SIZE,
      maxzoom: FIELD_TILE_MAXZOOM,
      encoding: 'custom',
      ...FIELD_ENCODING,
    });
    const labels = m.getStyle().layers.find((l) => l.type === 'symbol')?.id;
    m.addLayer({ id: layerId, type: 'color-relief', source: sourceId, paint }, labels);
  });

  onCleanup(() => {
    const m = map();
    if (!m) return;
    if (m.getLayer(layerId)) m.removeLayer(layerId);
    if (m.getSource(sourceId)) m.removeSource(sourceId);
  });

  return null;
}
