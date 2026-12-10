import type * as maplibregl from 'maplibre-gl';
import { createEffect, onSettled } from 'solid-js';
import { useMapContext } from '../MapContext';
import { createLayerPlace } from '../place';
import { DEFAULT_THEME, THEMES } from '@tpg-kit/tokens';
import { plainOf } from '../plain';

interface KmlOverlayLayerProps {
  id: string;
  data: GeoJSON.FeatureCollection;
}

const DEFAULT_COLOR = THEMES[DEFAULT_THEME]['accent-orange'];

export function KmlOverlayLayer(props: KmlOverlayLayerProps) {
  const { map, isReady } = useMapContext();
  // Where this component is written among the layers: its MapLibre layers go there (src/place.ts).
  const place = createLayerPlace();

  createEffect(
    () => {
      const m = map();
      if (!m || !isReady()) return null;
      // The data is handed to MapLibre as it is: plain, or a store read whole here, where the reads are tracked.
      return { m, id: props.id, data: plainOf(props.data) };
    },
    (next) => {
      if (!next) return;
      const { m, data } = next;

      const sourceId = `${next.id}-source`;
      const fillLayerId = `${next.id}-fill`;
      const lineLayerId = `${next.id}-line`;
      const pointLayerId = `${next.id}-point`;
      const labelLayerId = `${next.id}-label`;

      const existingSource = m.getSource(sourceId);
      if (existingSource) {
        (existingSource as maplibregl.GeoJSONSource).setData(data);
      } else {
        m.addSource(sourceId, {
          type: 'geojson',
          data,
        });

        // Polygon fills — uses simplestyle: fill, fill-opacity
        place.add(m, {
          id: fillLayerId,
          type: 'fill',
          source: sourceId,
          filter: ['==', ['geometry-type'], 'Polygon'],
          paint: {
            'fill-color': ['coalesce', ['get', 'fill'], ['get', 'color'], DEFAULT_COLOR],
            'fill-opacity': ['coalesce', ['get', 'fill-opacity'], 0.3],
          },
        });

        // Lines (LineString + Polygon outlines) — uses simplestyle: stroke, stroke-opacity, stroke-width
        place.add(m, {
          id: lineLayerId,
          type: 'line',
          source: sourceId,
          filter: ['any', ['==', ['geometry-type'], 'LineString'], ['==', ['geometry-type'], 'Polygon']],
          paint: {
            'line-color': ['coalesce', ['get', 'stroke'], ['get', 'color'], DEFAULT_COLOR],
            'line-width': ['coalesce', ['get', 'stroke-width'], 2],
            'line-opacity': ['coalesce', ['get', 'stroke-opacity'], 0.8],
          },
        });

        // Points — uses simplestyle: marker-color
        place.add(m, {
          id: pointLayerId,
          type: 'circle',
          source: sourceId,
          filter: ['==', ['geometry-type'], 'Point'],
          paint: {
            'circle-color': ['coalesce', ['get', 'marker-color'], ['get', 'stroke'], ['get', 'color'], DEFAULT_COLOR],
            'circle-radius': 5,
            'circle-stroke-width': 1,
            'circle-stroke-color': 'rgba(255, 255, 255, 0.6)',
          },
        });

        // Labels for named features
        place.add(m, {
          id: labelLayerId,
          type: 'symbol',
          source: sourceId,
          filter: ['has', 'name'],
          layout: {
            'text-field': ['get', 'name'],
            'text-size': 11,
            'text-offset': [0, 1.2],
            'text-anchor': 'top',
            'text-allow-overlap': false,
            'text-optional': true,
          },
          paint: {
            'text-color': ['coalesce', ['get', 'stroke'], ['get', 'color'], DEFAULT_COLOR],
            'text-halo-color': 'rgba(0, 0, 0, 0.8)',
            'text-halo-width': 1.5,
          },
        });
      }
    },
  );

  onSettled(() => () => {
    const m = map();
    if (!m) return;

    const sourceId = `${props.id}-source`;
    const fillLayerId = `${props.id}-fill`;
    const lineLayerId = `${props.id}-line`;
    const pointLayerId = `${props.id}-point`;
    const labelLayerId = `${props.id}-label`;

    [labelLayerId, pointLayerId, lineLayerId, fillLayerId].forEach((id) => {
      if (m.getLayer(id)) m.removeLayer(id);
    });
    if (m.getSource(sourceId)) m.removeSource(sourceId);
  });

  return place.mark;
}
