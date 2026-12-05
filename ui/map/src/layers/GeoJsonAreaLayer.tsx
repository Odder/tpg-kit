import type * as maplibregl from 'maplibre-gl';
import { createEffect, onCleanup } from 'solid-js';
import { useMapContext } from '../MapContext';
import { DEFAULT_THEME, THEMES } from '@tpg-kit/tokens';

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

  createEffect(() => {
    const m = map();
    if (!m || !isReady()) return;

    const sourceId = `${props.id}-source`;
    const fillId = `${props.id}-fill`;
    const lineId = `${props.id}-line`;

    const data: GeoJSON.FeatureCollection = props.data ?? { type: 'FeatureCollection', features: [] };

    const existing = m.getSource(sourceId);
    if (existing) {
      (existing as maplibregl.GeoJSONSource).setData(data);
      if (m.getLayer(fillId)) {
        m.setPaintProperty(fillId, 'fill-color', props.color ?? THEMES[DEFAULT_THEME]['accent-green']);
        m.setPaintProperty(fillId, 'fill-opacity', props.fillOpacity ?? 0.08);
      }
      if (m.getLayer(lineId)) {
        m.setPaintProperty(lineId, 'line-color', props.color ?? THEMES[DEFAULT_THEME]['accent-green']);
        m.setPaintProperty(lineId, 'line-width', props.lineWidth ?? 1.5);
        m.setPaintProperty(lineId, 'line-opacity', props.lineOpacity ?? 0.6);
      }
    } else {
      m.addSource(sourceId, { type: 'geojson', data });
      m.addLayer({
        id: fillId,
        type: 'fill',
        source: sourceId,
        paint: {
          'fill-color': props.color ?? THEMES[DEFAULT_THEME]['accent-green'],
          'fill-opacity': props.fillOpacity ?? 0.08,
        },
      });
      m.addLayer({
        id: lineId,
        type: 'line',
        source: sourceId,
        paint: {
          'line-color': props.color ?? THEMES[DEFAULT_THEME]['accent-green'],
          'line-width': props.lineWidth ?? 1.5,
          'line-opacity': props.lineOpacity ?? 0.6,
        },
      });
    }
  });

  onCleanup(() => {
    const m = map();
    if (!m) return;
    const sourceId = `${props.id}-source`;
    for (const layerId of [`${props.id}-fill`, `${props.id}-line`]) {
      if (m.getLayer(layerId)) m.removeLayer(layerId);
    }
    if (m.getSource(sourceId)) m.removeSource(sourceId);
  });

  return null;
}
