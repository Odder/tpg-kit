import type * as maplibregl from 'maplibre-gl';
import { createEffect, onSettled } from 'solid-js';
import { useMapContext } from '../MapContext';
import { createMade } from '../made';
import { createLayerPlace } from '../place';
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
  // Where this component is written among the layers: its MapLibre layers go there (src/place.ts).
  const place = createLayerPlace();
  // What it made, and under which id (src/made.ts): a new id makes it again. And whether a label
  // layer is among what it made.
  const made = createMade(place, (id) => ({ source: `${id}-source`, layers: [`${id}-label`, `${id}-line`, `${id}-fill`] }));
  let labelled = false;

  createEffect(
    () => {
      const m = map();
      if (!m || !isReady()) return null;
      const id = props.id;
      return {
        m,
        id,
        tileset: props.tileset,
        opacity: props.fillOpacity ?? 0.08,
        color: props.color,
        // The label is read while the layers are still to make or there's a label layer to write it
        // on, so on a layer made without one a later label re-runs nothing.
        label: !made.holds(m, id) || labelled ? { text: props.label } : null,
      };
    },
    function apply(next) {
      if (!next) {
        made.lost();
        return;
      }
      // Another layer still holds this id: made when it lets go.
      if (made.claim(next.m, next.id, () => apply(next)) === 'waiting') return;
      const { m, opacity, color } = next;
      const sourceId = `${next.id}-source`;
      const fillId = `${next.id}-fill`;
      const lineId = `${next.id}-line`;
      const labelId = `${next.id}-label`;
      const url = radiusTileUrl(next.tileset);

      const source = m.getSource(sourceId) as maplibregl.VectorTileSource | undefined;
      if (source) {
        if (source.tiles?.[0] !== url) source.setTiles([url]);
        m.setPaintProperty(fillId, 'fill-color', color);
        m.setPaintProperty(fillId, 'fill-opacity', opacity);
        m.setPaintProperty(lineId, 'line-color', color);
        labelled = !!m.getLayer(labelId);
        if (labelled && next.label) {
          m.setPaintProperty(labelId, 'text-color', color);
          m.setLayoutProperty(labelId, 'text-field', next.label.text ?? '');
        }
        return;
      }

      m.addSource(sourceId, { type: 'vector', tiles: [url], maxzoom: RADIUS_TILE_MAXZOOM });
      place.add(m, {
        id: fillId,
        type: 'fill',
        source: sourceId,
        'source-layer': RADIUS_TILE_LAYER,
        filter: ['==', ['geometry-type'], 'Polygon'],
        // No fill antialiasing: it hairlines every polygon edge, including the
        // synthetic seam where an outline was cut at the antimeridian. The
        // line layer draws the real outline.
        paint: { 'fill-color': color, 'fill-opacity': opacity, 'fill-antialias': false },
      });
      place.add(m, {
        id: lineId,
        type: 'line',
        source: sourceId,
        'source-layer': RADIUS_TILE_LAYER,
        filter: STROKE_FILTER,
        paint: { 'line-color': color, 'line-width': 2, 'line-opacity': 0.9 },
      });
      labelled = next.label?.text !== undefined;
      if (next.label?.text === undefined) return;
      place.add(m, {
        id: labelId,
        type: 'symbol',
        source: sourceId,
        'source-layer': RADIUS_TILE_LAYER,
        filter: STROKE_FILTER,
        layout: {
          'symbol-placement': 'line',
          'text-field': next.label.text,
          'text-size': 11,
          'text-offset': [0, -0.8],
          'text-allow-overlap': false,
          'symbol-spacing': 300,
        },
        paint: {
          'text-color': color,
          'text-halo-color': 'rgba(0, 0, 0, 0.8)',
          'text-halo-width': 1.5,
        },
      });
    },
  );

  // What was made comes down, under the id it was made under.
  onSettled(() => () => made.remove());

  return place.mark;
}
