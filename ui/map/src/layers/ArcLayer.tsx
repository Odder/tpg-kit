import type * as maplibregl from 'maplibre-gl';
import { createEffect, onSettled } from 'solid-js';
import { useMapContext } from '../MapContext';
import { createMade } from '../made';
import { createLayerPlace } from '../place';
import type { Coordinate } from '@tpg-kit/geo';
import { greatCircleSegments } from '@tpg-kit/geo';
import { startTimer, detectExcessiveCalls } from '@tpg-kit/base';
import { plainOf } from '../plain';

interface ArcLayerProps {
  id: string;
  start: Coordinate;
  end: Coordinate;
  color?: string;
  width?: number;
  dashArray?: number[];
  opacity?: number;
}

/**
 * Generate great-circle polyline segments between two coordinates.
 *
 * Delegates to the shared {@link greatCircleSegments} helper (adaptive density
 * for sub-meter accuracy when zoomed in, antimeridian splitting, and near-pole
 * longitude subdivision so the line never streaks the long way around the map).
 */
function generateGreatCircleArc(start: Coordinate, end: Coordinate): [number, number][][] {
  return greatCircleSegments(start, end, { minPoints: 100, adaptive: true });
}

function toGeoJSON(start: Coordinate, end: Coordinate) {
  const arcSegments = generateGreatCircleArc(start, end);

  return {
    type: 'FeatureCollection' as const,
    features: [
      {
        type: 'Feature' as const,
        geometry: {
          type: 'MultiLineString' as const,
          coordinates: arcSegments,
        },
        properties: {
          startLat: start.lat,
          startLng: start.lng,
          endLat: end.lat,
          endLng: end.lng,
        },
      },
    ],
  };
}

export function ArcLayer(props: ArcLayerProps) {
  const { map, isReady } = useMapContext();
  // Where this component is written among the layers: its MapLibre layers go there (src/place.ts).
  const place = createLayerPlace();
  // What it made, and under which id (src/made.ts): until it's made the effect also reads what only
  // making it uses, and a new id makes it again.
  const made = createMade(place, (id) => ({ source: `${id}-arc-source`, layers: [`${id}-arc-layer`] }));

  createEffect(
    () => {
      const id = props.id;
      const m = map();
      if (!m || !isReady()) return { id, m: null };
      return {
        id,
        m,
        // The two ends are read here, where the reads are tracked (a store's too).
        data: toGeoJSON(props.start, props.end),
        color: props.color ?? '#ffffff',
        width: props.width ?? 2,
        opacity: props.opacity ?? 0.8,
        // What only making the layer uses is read only until it's made, so a later change to it
        // re-runs nothing.
        make: made.holds(m, id) ? null : { dashArray: plainOf(props.dashArray) },
      };
    },
    function apply(next) {
      const effectTimer = startTimer('EFFECT', `ArcLayer:update:${next.id}`);
      detectExcessiveCalls(`ArcLayer:effect:${next.id}`, 10);

      if (!next.m) {
        made.lost();
        effectTimer.stop({ status: 'not_ready' });
        return;
      }
      // Another layer still holds this id: made when it lets go.
      if (made.claim(next.m, next.id, () => apply(next)) === 'waiting') return;
      const { m, data } = next;

      const sourceId = `${next.id}-arc-source`;
      const layerId = `${next.id}-arc-layer`;

      const existingSource = m.getSource(sourceId);
      if (existingSource) {
        (existingSource as maplibregl.GeoJSONSource).setData(data);
        // Update paint properties reactively
        if (m.getLayer(layerId)) {
          m.setPaintProperty(layerId, 'line-color', next.color);
          m.setPaintProperty(layerId, 'line-width', next.width);
          m.setPaintProperty(layerId, 'line-opacity', next.opacity);
        }
        effectTimer.stop({ isUpdate: true });
      } else if (next.make) {
        m.addSource(sourceId, {
          type: 'geojson',
          data,
        });

        const paintConfig: Record<string, unknown> = {
          'line-color': next.color,
          'line-width': next.width,
          'line-opacity': next.opacity,
        };

        if (next.make.dashArray) {
          paintConfig['line-dasharray'] = next.make.dashArray;
        }

        place.add(m, {
          id: layerId,
          type: 'line',
          source: sourceId,
          paint: paintConfig as maplibregl.LineLayerSpecification['paint'],
          layout: {
            'line-cap': 'round',
            'line-join': 'round',
          },
        });

        effectTimer.stop({ isUpdate: false });
      }
    },
  );

  // What was made comes down, under the id it was made under.
  onSettled(() => () => made.remove());

  return place.mark;
}
