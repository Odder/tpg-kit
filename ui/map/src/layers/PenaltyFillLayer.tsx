import type * as maplibregl from 'maplibre-gl';
import { createEffect, onSettled } from 'solid-js';
import { useMapContext } from '../MapContext';
import { createLayerPlace } from '../place';
import { DEFAULT_THEME, THEMES } from '@tpg-kit/tokens';
import { plainOf } from '../plain';

interface PenaltyFillLayerProps {
  id: string;
  /**
   * Polygons each carrying `properties.opacity` (0–1). Everything goes in ONE
   * layer on purpose: overlapping fills then composite, and with
   * `opacity = 1 − weight` the survivor is exactly `w₁ × w₂` — the same
   * multiplication the sampler does. Split across layers it would still look
   * similar, but it would stop being the calculation.
   */
  features: GeoJSON.Feature[];
  /** Single colour for the whole field (intensity lives in the opacity). */
  color?: string;
}

const DEFAULT_COLOR = THEMES[DEFAULT_THEME]['accent-red'];

/**
 * A single-hue fill whose per-feature opacity encodes strength. Used for the
 * host generator's penalty field: region weights, no-pick zones and rounds
 * carried forward all drawn in the same red, combining as they overlap.
 */
export function PenaltyFillLayer(props: PenaltyFillLayerProps) {
  const { map, isReady } = useMapContext();
  // Where this component is written among the layers: its MapLibre layers go there (src/place.ts).
  const place = createLayerPlace();

  createEffect(
    () => {
      const m = map();
      if (!m || !isReady()) return null;
      // The features are handed to MapLibre as they are: plain, or a store read whole here, where the reads are tracked.
      return { m, id: props.id, features: plainOf(props.features), color: props.color ?? DEFAULT_COLOR };
    },
    (next) => {
      if (!next) return;
      const { m, color } = next;
      const sourceId = `${next.id}-source`;
      const fillId = `${next.id}-fill`;

      const data: GeoJSON.FeatureCollection = { type: 'FeatureCollection', features: next.features };
      const opacity: maplibregl.ExpressionSpecification = ['coalesce', ['get', 'opacity'], 0.5];

      const existing = m.getSource(sourceId);
      if (existing) {
        (existing as maplibregl.GeoJSONSource).setData(data);
        if (m.getLayer(fillId)) {
          m.setPaintProperty(fillId, 'fill-color', color);
          m.setPaintProperty(fillId, 'fill-opacity', opacity);
        }
        return;
      }
      m.addSource(sourceId, { type: 'geojson', data });
      place.add(m, {
        id: fillId,
        type: 'fill',
        source: sourceId,
        paint: { 'fill-color': color, 'fill-opacity': opacity },
      });
    },
  );

  onSettled(() => () => {
    const m = map();
    if (!m) return;
    const sourceId = `${props.id}-source`;
    const fillId = `${props.id}-fill`;
    if (m.getLayer(fillId)) m.removeLayer(fillId);
    if (m.getSource(sourceId)) m.removeSource(sourceId);
  });

  return place.mark;
}
