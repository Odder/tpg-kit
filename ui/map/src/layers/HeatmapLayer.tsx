import type * as maplibregl from 'maplibre-gl';
import { createEffect, onSettled } from 'solid-js';
import { useMapContext } from '../MapContext';
import { createMade } from '../made';
import { createLayerPlace } from '../place';
import { DEFAULT_THEME, THEMES } from '@tpg-kit/tokens';
import { plainOf } from '../plain';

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
  // Where this component is written among the layers: its MapLibre layers go there (src/place.ts).
  const place = createLayerPlace();
  // What it made, and under which id (src/made.ts): until it's made the effect also reads what only
  // making it uses, and a new id makes it again.
  const made = createMade(place, (id) => ({ source: `${id}-source`, layers: [`${id}-fill`] }));

  createEffect(
    () => {
      const m = map();
      if (!m || !isReady()) return null;
      const id = props.id;
      return {
        m,
        id,
        // Handed to MapLibre as it is: plain, or a store read whole here, where the reads are tracked.
        data: plainOf(props.data),
        minDist: props.minDistance,
        maxDist: props.maxDistance,
        colorMode: props.colorMode ?? 'gradient',
        valueProperty: props.valueProperty ?? 'distance',
        // What only making the layer uses is read only until it's made, so a later change to it
        // re-runs nothing.
        make: made.holds(m, id) ? null : { opacity: props.opacity ?? 0.55 },
      };
    },
    function apply(next) {
      if (!next) {
        made.lost();
        return;
      }
      // Another layer still holds this id: made when it lets go.
      if (made.claim(next.m, next.id, () => apply(next)) === 'waiting') return;
      const { m, make, data, minDist, maxDist } = next;

      const sourceId = `${next.id}-source`;
      const fillLayerId = `${next.id}-fill`;

      const value: maplibregl.ExpressionSpecification = ['get', next.valueProperty];

      let fillColor: maplibregl.ExpressionSpecification;
      if (next.colorMode === 'binary') {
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
      } else if (make) {
        m.addSource(sourceId, {
          type: 'geojson',
          data,
        });

        place.add(m, {
          id: fillLayerId,
          type: 'fill',
          source: sourceId,
          paint: {
            'fill-color': fillColor,
            'fill-opacity': make.opacity,
            // Adjacent grid cells share edges; antialiasing them draws a visible
            // lattice of seams over the whole surface.
            'fill-antialias': false,
          },
        });
      }
    },
  );

  // What was made comes down, under the id it was made under.
  onSettled(() => () => made.remove());

  return place.mark;
}
