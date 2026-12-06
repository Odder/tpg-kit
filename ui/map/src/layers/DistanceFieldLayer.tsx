import type * as maplibregl from 'maplibre-gl';
import { createEffect, onSettled } from 'solid-js';
import { useMapContext } from '../MapContext';
import { createLayerPlace } from '../place';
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
 * not a recompute. Sits under the basemap's labels; on a basemap that has
 * none, where it's written among the page's layers.
 */
export function DistanceFieldLayer(props: DistanceFieldLayerProps) {
  const { map, isReady } = useMapContext();
  // Where this component is written among the layers: its layer goes there, or under the basemap's
  // labels when those are lower (src/place.ts).
  const place = createLayerPlace();

  const color = (): maplibregl.ExpressionSpecification => ['interpolate', ['linear'], ['elevation'], ...props.stops.flatMap(([km, c]) => [km, c])];

  createEffect(
    () => {
      const m = map();
      if (!m || !isReady()) return null;
      return { m, id: props.id, tileset: props.tileset, color: color(), opacity: props.opacity ?? 1 };
    },
    (next) => {
      if (!next) return;
      const { m } = next;
      const sourceId = `${next.id}-source`;
      const layerId = `${next.id}-relief`;
      const url = radiusFieldUrl(next.tileset);
      const paint = { 'color-relief-color': next.color, 'color-relief-opacity': next.opacity };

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
      // The style's first symbol layer: the basemap's labels, or on a basemap without any, one of the page's own.
      const labels = m.getStyle().layers.find((l) => l.type === 'symbol')?.id;
      place.add(m, { id: layerId, type: 'color-relief', source: sourceId, paint }, labels);
    },
  );

  onSettled(() => () => {
    const m = map();
    if (!m) return;
    const sourceId = `${props.id}-source`;
    const layerId = `${props.id}-relief`;
    if (m.getLayer(layerId)) m.removeLayer(layerId);
    if (m.getSource(sourceId)) m.removeSource(sourceId);
  });

  return place.mark;
}
