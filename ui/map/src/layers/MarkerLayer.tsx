import type * as maplibregl from 'maplibre-gl';
import { createEffect, onSettled } from 'solid-js';
import { useMapContext } from '../MapContext';
import { createMade } from '../made';
import { createLayerPlace } from '../place';
import type { Coordinate, Point } from '@tpg-kit/geo';

const MOBILE_HIT_PAD = 4;
const isTouchDevice = typeof window !== 'undefined' && ('ontouchstart' in window || navigator.maxTouchPoints > 0);

interface MarkerLayerProps {
  id: string;
  points: (Coordinate | Point)[];
  color: string;
  size?: number;
  opacity?: number;
  strokeWidth?: number; // Stroke width in pixels (default 2)
  onClick?: (point: Coordinate | Point, screenPos: { x: number; y: number }, index: number) => void;
  onContextMenu?: (point: Coordinate | Point, screenPos: { x: number; y: number }, index: number) => void;
}

function toGeoJSON(points: (Coordinate | Point)[]) {
  return {
    type: 'FeatureCollection' as const,
    features: points.map((point, index) => ({
      type: 'Feature' as const,
      id: index,
      geometry: {
        type: 'Point' as const,
        coordinates: [point.lng, point.lat],
      },
      properties: {
        index,
        description: 'description' in point ? point.description : undefined,
        radius: 'radius' in point ? point.radius : undefined,
      },
    })),
  };
}

// Generate a signature for points array to detect actual changes
function getPointsSignature(points: (Coordinate | Point)[]): string {
  if (points.length === 0) return '';
  // Sample points for large arrays to keep signature fast
  const sampleSize = Math.min(points.length, 100);
  const step = Math.max(1, Math.floor(points.length / sampleSize));
  let sig = `${points.length}:`;
  for (let i = 0; i < points.length; i += step) {
    const p = points[i];
    sig += `${p.lat.toFixed(5)},${p.lng.toFixed(5)};`;
  }
  return sig;
}

export function MarkerLayer(props: MarkerLayerProps) {
  const { map, isReady } = useMapContext();
  // Where this component is written among the layers: its MapLibre layers go there (src/place.ts).
  const place = createLayerPlace();
  let lastPointsSignature = '';
  // What it made, and under which id, with its listeners (src/made.ts): until it's made the effect
  // also reads what only making it uses, and a new id makes it again.
  const made = createMade(place, (id) => ({ source: `${id}-source`, layers: [`${id}-layer`] }));

  createEffect(
    () => {
      const m = map();
      if (!m || !isReady()) return null;

      const id = props.id;
      const isInteractive = !!(props.onClick || props.onContextMenu);
      const hitPad = isTouchDevice && isInteractive ? MOBILE_HIT_PAD : 0;
      const baseStrokeW = props.strokeWidth ?? 2;
      // The points are read here, where the reads are tracked (a store's too): the signature every
      // run, and the GeoJSON when it will go to the source (the layer is still to make, or the
      // signature moved).
      const points = props.points;
      const signature = getPointsSignature(points);
      return {
        id,
        m,
        signature,
        data: !made.holds(m, id) || signature !== lastPointsSignature ? toGeoJSON(points) : null,
        strokeW: hitPad > 0 ? Math.max(baseStrokeW, hitPad) : baseStrokeW,
        size: props.size ?? 6,
        color: props.color,
        opacity: props.opacity ?? 1,
        // What only making the layer uses is read only until it's made, so a later change to it
        // re-runs nothing.
        make: made.holds(m, id) ? null : { onContextMenu: !!props.onContextMenu, onClick: !!props.onClick },
      };
    },
    function apply(next) {
      if (!next) {
        made.lost();
        return;
      }
      // Another layer still holds this id: made when it lets go.
      const claim = made.claim(next.m, next.id, () => apply(next));
      if (claim === 'waiting') return;

      const sourceId = `${next.id}-source`;
      const layerId = `${next.id}-layer`;
      const { m, make, data, signature, strokeW } = next;

      // MarkerLayer has a visible white stroke — keep it opaque even with hit padding
      const strokeOpacity = next.opacity;

      const existingSource = m.getSource(sourceId);
      if (existingSource) {
        // Only update if points actually changed
        if (data && signature !== lastPointsSignature) {
          lastPointsSignature = signature;
          (existingSource as maplibregl.GeoJSONSource).setData(data);
        }
        // Always update paint properties reactively
        if (m.getLayer(layerId)) {
          m.setPaintProperty(layerId, 'circle-radius', next.size);
          m.setPaintProperty(layerId, 'circle-color', next.color);
          m.setPaintProperty(layerId, 'circle-opacity', next.opacity);
          m.setPaintProperty(layerId, 'circle-stroke-width', strokeW);
          m.setPaintProperty(layerId, 'circle-stroke-opacity', strokeOpacity);
        }
      } else if (make && data) {
        lastPointsSignature = signature;
        m.addSource(sourceId, {
          type: 'geojson',
          data,
        });

        place.add(m, {
          id: layerId,
          type: 'circle',
          source: sourceId,
          paint: {
            'circle-radius': next.size,
            'circle-color': next.color,
            'circle-opacity': next.opacity,
            'circle-stroke-width': strokeW,
            'circle-stroke-color': '#ffffff',
            'circle-stroke-opacity': strokeOpacity,
          },
        });
      }

      // The listeners go on with the layer, made or found, and come off with it (src/made.ts).
      if (claim !== 'fresh' || !make) return;
      // Context menu handler — used for both right-click and left-click on points
      if (make.onContextMenu) {
        const handleContextAction = (e: maplibregl.MapMouseEvent) => {
          const features = m.queryRenderedFeatures(e.point, { layers: [layerId] });
          if (features.length > 0) {
            (e.originalEvent as any)._layerHandled = true;
            const feature = features[0];
            const index = feature.properties?.index ?? 0;
            const point = props.points[index];
            if (point) {
              props.onContextMenu!(point, { x: e.originalEvent.clientX, y: e.originalEvent.clientY }, index);
            }
          }
        };
        made.on('contextmenu', layerId, handleContextAction);
        // Desktop summons the menu via right-click only; on touch a tap opens it.
        if (isTouchDevice) {
          made.on('click', layerId, handleContextAction);
        }
      } else if (make.onClick) {
        made.on('click', layerId, (e: maplibregl.MapMouseEvent) => {
          const features = m.queryRenderedFeatures(e.point, { layers: [layerId] });
          if (features.length > 0) {
            e.originalEvent.stopPropagation();
            const feature = features[0];
            const index = feature.properties?.index ?? 0;
            const point = props.points[index];
            if (point) {
              props.onClick!(point, { x: e.point.x, y: e.point.y }, index);
            }
          }
        });
      }

      // Change cursor on hover if interactive
      if (make.onClick || make.onContextMenu) {
        made.on('mouseenter', layerId, () => {
          m.getCanvas().style.cursor = 'pointer';
        });
        made.on('mouseleave', layerId, () => {
          m.getCanvas().style.cursor = '';
        });
      }
    },
  );

  // What was made comes down, with its listeners, under the id it was made under.
  onSettled(() => () => made.remove());

  return place.mark;
}
