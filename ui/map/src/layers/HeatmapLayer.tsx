import type * as maplibregl from 'maplibre-gl';
import { createEffect, onCleanup } from 'solid-js';
import { useMapContext } from '../MapContext';
import { DEFAULT_THEME, THEMES } from '@tpg-kit/tokens';

export type HeatmapColorMode = 'gradient' | 'binary';

interface HeatmapLayerProps {
  id: string;
  data: GeoJSON.FeatureCollection;
  opacity?: number;
  /** Range the ramp spans, in whatever unit `valueProperty` carries. */
  minDistance: number;
  maxDistance: number;
  colorMode?: HeatmapColorMode;
  /** Feature property the ramp reads. Defaults to `distance`. */
  valueProperty?: string;
}

export function HeatmapLayer(props: HeatmapLayerProps) {
  const { map, isReady } = useMapContext();

  createEffect(() => {
    const m = map();
    if (!m || !isReady()) return;

    const sourceId = `${props.id}-source`;
    const fillLayerId = `${props.id}-fill`;

    const data = props.data;
    const minDist = props.minDistance;
    const maxDist = props.maxDistance;

    const colorMode = props.colorMode ?? 'gradient';
    const value: maplibregl.ExpressionSpecification = ['get', props.valueProperty ?? 'distance'];

    let fillColor: maplibregl.ExpressionSpecification;
    if (colorMode === 'binary') {
      // Sharp cutoff at maxDistance (the color cap): green below, red above
      fillColor = [
        'step',
        value,
        THEMES[DEFAULT_THEME]['accent-green'], // below cap: green
        maxDist,
        THEMES[DEFAULT_THEME]['accent-red'], // at/above cap: red
      ];
    } else {
      // Smooth gradient: green → yellow → orange → red
      const midDist1 = minDist + (maxDist - minDist) * 0.33;
      const midDist2 = minDist + (maxDist - minDist) * 0.66;
      fillColor = [
        'interpolate',
        ['linear'],
        value,
        minDist,
        THEMES[DEFAULT_THEME]['accent-green'],
        midDist1,
        THEMES[DEFAULT_THEME]['accent-yellow'],
        midDist2,
        THEMES[DEFAULT_THEME]['accent-orange'],
        maxDist,
        THEMES[DEFAULT_THEME]['accent-red'],
      ];
    }

    const existingSource = m.getSource(sourceId);
    if (existingSource) {
      (existingSource as maplibregl.GeoJSONSource).setData(data);
      if (m.getLayer(fillLayerId)) {
        m.setPaintProperty(fillLayerId, 'fill-color', fillColor);
      }
    } else {
      m.addSource(sourceId, {
        type: 'geojson',
        data,
      });

      m.addLayer({
        id: fillLayerId,
        type: 'fill',
        source: sourceId,
        paint: {
          'fill-color': fillColor,
          'fill-opacity': props.opacity ?? 0.55,
          // Adjacent grid cells share edges; antialiasing them draws a visible
          // lattice of seams over the whole surface.
          'fill-antialias': false,
        },
      });
    }
  });

  onCleanup(() => {
    const m = map();
    if (!m) return;

    const fillLayerId = `${props.id}-fill`;
    const sourceId = `${props.id}-source`;

    if (m.getLayer(fillLayerId)) {
      m.removeLayer(fillLayerId);
    }
    if (m.getSource(sourceId)) {
      m.removeSource(sourceId);
    }
  });

  return null;
}
