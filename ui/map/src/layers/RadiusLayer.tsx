import type * as maplibregl from 'maplibre-gl';
import { createEffect, onCleanup } from 'solid-js';
import { useMapContext } from '../MapContext';
import { radiusTileUrl } from '@tpg-kit/maplibre/radius';
import { RADIUS_TILE_LAYER, RADIUS_TILE_MAXZOOM } from '@tpg-kit/geo';

interface RadiusLayerProps {
  id: string;
  /** From computeRadiusOutline — the worker serves its tiles. */
  tileset: string;
  color: string;
  /** Written along the outline, e.g. "100 km". */
  label?: string;
  /** Opacity of the enclosed-area wash (default 0.08). */
  fillOpacity?: number;
}

/** Strokes are LineStrings, plus Polygons whose rings are all real outline. */
const STROKE_FILTER: maplibregl.FilterSpecification = ['any', ['==', ['geometry-type'], 'LineString'], ['==', ['get', 'stroke'], true]];

/**
 * A radius outline ("everywhere within N of these points") drawn from vector
 * tiles the radius worker cuts — the page never holds the geometry, so
 * hundreds of thousands of points cost it nothing but tile buffers. Styled
 * like ContourLayer: wash, 2px stroke, label along the line.
 */
export function RadiusLayer(props: RadiusLayerProps) {
  const { map, isReady } = useMapContext();
  const sourceId = `${props.id}-source`;
  const fillId = `${props.id}-fill`;
  const lineId = `${props.id}-line`;
  const labelId = `${props.id}-label`;

  createEffect(() => {
    const m = map();
    if (!m || !isReady()) return;
    const url = radiusTileUrl(props.tileset);
    const opacity = props.fillOpacity ?? 0.08;

    const source = m.getSource(sourceId) as maplibregl.VectorTileSource | undefined;
    if (source) {
      if (source.tiles?.[0] !== url) source.setTiles([url]);
      m.setPaintProperty(fillId, 'fill-color', props.color);
      m.setPaintProperty(fillId, 'fill-opacity', opacity);
      m.setPaintProperty(lineId, 'line-color', props.color);
      if (m.getLayer(labelId)) {
        m.setPaintProperty(labelId, 'text-color', props.color);
        m.setLayoutProperty(labelId, 'text-field', props.label ?? '');
      }
      return;
    }

    m.addSource(sourceId, { type: 'vector', tiles: [url], maxzoom: RADIUS_TILE_MAXZOOM });
    m.addLayer({
      id: fillId,
      type: 'fill',
      source: sourceId,
      'source-layer': RADIUS_TILE_LAYER,
      filter: ['==', ['geometry-type'], 'Polygon'],
      // No fill antialiasing: it hairlines every polygon edge, including the
      // synthetic seam where an outline was cut at the antimeridian. The
      // line layer draws the real outline.
      paint: { 'fill-color': props.color, 'fill-opacity': opacity, 'fill-antialias': false },
    });
    m.addLayer({
      id: lineId,
      type: 'line',
      source: sourceId,
      'source-layer': RADIUS_TILE_LAYER,
      filter: STROKE_FILTER,
      paint: { 'line-color': props.color, 'line-width': 2, 'line-opacity': 0.9 },
    });
    if (props.label === undefined) return;
    m.addLayer({
      id: labelId,
      type: 'symbol',
      source: sourceId,
      'source-layer': RADIUS_TILE_LAYER,
      filter: STROKE_FILTER,
      layout: {
        'symbol-placement': 'line',
        'text-field': props.label ?? '',
        'text-size': 11,
        'text-offset': [0, -0.8],
        'text-allow-overlap': false,
        'symbol-spacing': 300,
      },
      paint: {
        'text-color': props.color,
        'text-halo-color': 'rgba(0, 0, 0, 0.8)',
        'text-halo-width': 1.5,
      },
    });
  });

  onCleanup(() => {
    const m = map();
    if (!m) return;
    for (const id of [labelId, lineId, fillId]) if (m.getLayer(id)) m.removeLayer(id);
    if (m.getSource(sourceId)) m.removeSource(sourceId);
  });

  return null;
}
