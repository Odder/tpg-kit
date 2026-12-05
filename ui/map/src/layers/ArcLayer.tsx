import type * as maplibregl from 'maplibre-gl';
import { createEffect, onCleanup } from 'solid-js';
import { useMapContext } from '../MapContext';
import type { Coordinate } from '@tpg-kit/geo';
import { greatCircleSegments } from '@tpg-kit/geo';
import { startTimer, detectExcessiveCalls } from '@tpg-kit/base';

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

  createEffect(() => {
    const effectTimer = startTimer('EFFECT', `ArcLayer:update:${props.id}`);
    detectExcessiveCalls(`ArcLayer:effect:${props.id}`, 10);

    const m = map();
    if (!m || !isReady()) {
      effectTimer.stop({ status: 'not_ready' });
      return;
    }

    const sourceId = `${props.id}-arc-source`;
    const layerId = `${props.id}-arc-layer`;
    const data = toGeoJSON(props.start, props.end);

    const existingSource = m.getSource(sourceId);
    if (existingSource) {
      (existingSource as maplibregl.GeoJSONSource).setData(data);
      // Update paint properties reactively
      if (m.getLayer(layerId)) {
        m.setPaintProperty(layerId, 'line-color', props.color ?? '#ffffff');
        m.setPaintProperty(layerId, 'line-width', props.width ?? 2);
        m.setPaintProperty(layerId, 'line-opacity', props.opacity ?? 0.8);
      }
      effectTimer.stop({ isUpdate: true });
    } else {
      m.addSource(sourceId, {
        type: 'geojson',
        data,
      });

      const paintConfig: Record<string, unknown> = {
        'line-color': props.color ?? '#ffffff',
        'line-width': props.width ?? 2,
        'line-opacity': props.opacity ?? 0.8,
      };

      if (props.dashArray) {
        paintConfig['line-dasharray'] = props.dashArray;
      }

      m.addLayer({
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
  });

  onCleanup(() => {
    const m = map();
    if (!m) return;

    const sourceId = `${props.id}-arc-source`;
    const layerId = `${props.id}-arc-layer`;

    if (m.getLayer(layerId)) {
      m.removeLayer(layerId);
    }
    if (m.getSource(sourceId)) {
      m.removeSource(sourceId);
    }
  });

  return null;
}
