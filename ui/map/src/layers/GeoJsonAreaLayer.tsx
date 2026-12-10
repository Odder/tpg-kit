import type * as maplibregl from 'maplibre-gl';
import { createEffect, onSettled } from 'solid-js';
import { useMapContext } from '../MapContext';
import { createLayerPlace } from '../place';
import { DEFAULT_THEME, THEMES } from '@tpg-kit/tokens';
import { plainOf } from '../plain';

interface GeoJsonAreaLayerProps {
  id: string;
  /** Polygon features to outline (null hides the layer). */
  data: GeoJSON.FeatureCollection | null;
  color?: string;
  fillOpacity?: number;
  lineWidth?: number;
  lineOpacity?: number;
}

/**
 * Subtle fill + outline for an arbitrary polygon FeatureCollection — used by
 * the Host generator to show the area targets can land in.
 */
export function GeoJsonAreaLayer(props: GeoJsonAreaLayerProps) {
  const { map, isReady } = useMapContext();
  // Where this component is written among the layers: its MapLibre layers go there (src/place.ts).
  const place = createLayerPlace();

  createEffect(
    () => {
      const m = map();
      if (!m || !isReady()) return null;
      return {
        m,
        id: props.id,
        // Handed to MapLibre as it is: plain, or a store read whole here, where the reads are tracked.
        data: plainOf(props.data),
        color: props.color,
        fillOpacity: props.fillOpacity ?? 0.08,
        lineWidth: props.lineWidth ?? 1.5,
        lineOpacity: props.lineOpacity ?? 0.6,
      };
    },
    (next) => {
      if (!next) return;
      const { m } = next;

      const sourceId = `${next.id}-source`;
      const fillId = `${next.id}-fill`;
      const lineId = `${next.id}-line`;

      const data: GeoJSON.FeatureCollection = next.data ?? { type: 'FeatureCollection', features: [] };

      const existing = m.getSource(sourceId);
      if (existing) {
        (existing as maplibregl.GeoJSONSource).setData(data);
        if (m.getLayer(fillId)) {
          m.setPaintProperty(fillId, 'fill-color', next.color ?? THEMES[DEFAULT_THEME]['accent-green']);
          m.setPaintProperty(fillId, 'fill-opacity', next.fillOpacity);
        }
        if (m.getLayer(lineId)) {
          m.setPaintProperty(lineId, 'line-color', next.color ?? THEMES[DEFAULT_THEME]['accent-green']);
          m.setPaintProperty(lineId, 'line-width', next.lineWidth);
          m.setPaintProperty(lineId, 'line-opacity', next.lineOpacity);
        }
      } else {
        m.addSource(sourceId, { type: 'geojson', data });
        place.add(m, {
          id: fillId,
          type: 'fill',
          source: sourceId,
          paint: {
            'fill-color': next.color ?? THEMES[DEFAULT_THEME]['accent-green'],
            'fill-opacity': next.fillOpacity,
          },
        });
        place.add(m, {
          id: lineId,
          type: 'line',
          source: sourceId,
          paint: {
            'line-color': next.color ?? THEMES[DEFAULT_THEME]['accent-green'],
            'line-width': next.lineWidth,
            'line-opacity': next.lineOpacity,
          },
        });
      }
    },
  );

  onSettled(() => () => {
    const m = map();
    if (!m) return;
    const sourceId = `${props.id}-source`;
    for (const layerId of [`${props.id}-fill`, `${props.id}-line`]) {
      if (m.getLayer(layerId)) m.removeLayer(layerId);
    }
    if (m.getSource(sourceId)) m.removeSource(sourceId);
  });

  return place.mark;
}
