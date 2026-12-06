import type * as maplibregl from 'maplibre-gl';
import { createEffect, onSettled } from 'solid-js';
import { useMapContext } from '../MapContext';
import { createLayerPlace } from '../place';
import type { Point } from '@tpg-kit/geo';
import { startTimer, detectExcessiveCalls } from '@tpg-kit/base';

// On touch devices, pad interactive circles with a transparent stroke to enlarge the hit target
const MOBILE_HIT_PAD = 4; // extra px of invisible stroke on each side
const isTouchDevice = typeof window !== 'undefined' && ('ontouchstart' in window || navigator.maxTouchPoints > 0);

interface CircleLayerProps {
  id: string;
  points: Point[];
  color: string;
  opacity?: number;
  radiusScale?: number; // Scale factor for radius (default 1)
  minPixelRadius?: number; // Minimum radius in pixels for visibility/interactivity (default 4)
  strokeWidth?: number; // Stroke width in pixels (default 1)
  onClick?: (point: Point, screenPos: { x: number; y: number }) => void;
  onContextMenu?: (point: Point, screenPos: { x: number; y: number }) => void;
}

function toGeoJSON(points: Point[]) {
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
        radius: (point.radius ?? 10) * 1000, // km to meters
        description: point.description ?? '',
      },
    })),
  };
}

// Generate a signature for points array to detect actual changes
function getPointsSignature(points: Point[]): string {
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

export function CircleLayer(props: CircleLayerProps) {
  const { map, isReady } = useMapContext();
  // Where this component is written among the layers: its MapLibre layers go there (src/place.ts).
  const place = createLayerPlace();
  let clickHandler: ((e: maplibregl.MapMouseEvent) => void) | null = null;
  let contextMenuHandler: ((e: maplibregl.MapMouseEvent) => void) | null = null;
  let lastPointsSignature = '';
  // Whether the last run found the layer or made it: until then the effect also reads what only
  // making it uses.
  let made = false;

  createEffect(
    () => {
      const id = props.id;
      const m = map();
      if (!m || !isReady()) return { id, m: null };

      const isInteractive = !!(props.onClick || props.onContextMenu);
      // On touch devices, use transparent stroke to expand hit target without changing visual size
      const hitPad = isTouchDevice && isInteractive ? MOBILE_HIT_PAD : 0;
      const baseStrokeW = props.strokeWidth ?? 1;
      // The points are read here, where the reads are tracked (a store's too): the signature every
      // run, and the GeoJSON when it will go to the source (the layer is still to make, or the
      // signature moved).
      const points = props.points;
      const signature = getPointsSignature(points);
      return {
        id,
        m,
        signature,
        data: !made || signature !== lastPointsSignature ? toGeoJSON(points) : null,
        count: points.length,
        minRadius: props.minPixelRadius ?? 4,
        strokeW: hitPad > 0 ? Math.max(baseStrokeW, hitPad) : baseStrokeW,
        strokeOpacity: hitPad > 0 && baseStrokeW === 0 ? 0 : 0.8,
        color: props.color,
        opacity: props.opacity ?? 1,
        // What only making the layer uses is read only until it's made, so a later change to it
        // re-runs nothing.
        make: made ? null : { onContextMenu: !!props.onContextMenu, onClick: !!props.onClick },
      };
    },
    (next) => {
      const effectTimer = startTimer('EFFECT', `CircleLayer:update:${next.id}`);
      detectExcessiveCalls(`CircleLayer:effect:${next.id}`, 10);

      if (!next.m) {
        made = false;
        effectTimer.stop({ status: 'not_ready' });
        return;
      }

      const sourceId = `${next.id}-source`;
      const layerId = `${next.id}-layer`;
      const { m, make, data, signature, minRadius, strokeW, strokeOpacity } = next;

      const existingSource = m.getSource(sourceId);
      if (existingSource) {
        // Only update if points actually changed
        if (data && signature !== lastPointsSignature) {
          lastPointsSignature = signature;
          (existingSource as maplibregl.GeoJSONSource).setData(data);
        }
        // Always update paint properties reactively
        if (m.getLayer(layerId)) {
          m.setPaintProperty(layerId, 'circle-radius', ['interpolate', ['linear'], ['zoom'], 0, minRadius, 8, minRadius, 12, minRadius + 2, 16, minRadius + 4]);
          m.setPaintProperty(layerId, 'circle-color', next.color);
          m.setPaintProperty(layerId, 'circle-opacity', next.opacity);
          m.setPaintProperty(layerId, 'circle-stroke-width', strokeW);
          m.setPaintProperty(layerId, 'circle-stroke-color', next.color);
          m.setPaintProperty(layerId, 'circle-stroke-opacity', strokeOpacity);
        }
        effectTimer.stop({ points: next.count, isUpdate: true });
      } else if (make && data) {
        lastPointsSignature = signature;
        // Add new source and layer
        m.addSource(sourceId, {
          type: 'geojson',
          data,
        });

        place.add(m, {
          id: layerId,
          type: 'circle',
          source: sourceId,
          paint: {
            // Use interpolate with zoom at top level, ensuring minimum size at all zoom levels
            'circle-radius': [
              'interpolate',
              ['linear'],
              ['zoom'],
              0,
              minRadius, // Minimum size at low zoom
              8,
              minRadius, // Keep minimum until zoom 8
              12,
              minRadius + 2, // Slightly larger at medium zoom
              16,
              minRadius + 4, // Larger at high zoom for easier clicking
            ],
            'circle-color': next.color,
            'circle-opacity': next.opacity,
            'circle-stroke-width': strokeW,
            'circle-stroke-color': next.color,
            'circle-stroke-opacity': strokeOpacity,
          },
        });

        // Context menu handler — right-click on points (and taps, when the
        // layer has no click action of its own).
        if (make.onContextMenu) {
          const handleContextAction = (e: maplibregl.MapMouseEvent) => {
            const features = m.queryRenderedFeatures(e.point, { layers: [layerId] });
            if (features.length > 0) {
              (e.originalEvent as any)._layerHandled = true;
              const feature = features[0];
              const index = feature.properties?.index ?? feature.id ?? 0;
              const point = props.points[index as number];
              if (point) {
                props.onContextMenu!(point, { x: e.originalEvent.clientX, y: e.originalEvent.clientY });
              }
            }
          };
          contextMenuHandler = handleContextAction;
          m.on('contextmenu', layerId, contextMenuHandler);
          // Touch has no right-click: a tap summons the menu — but only when
          // the layer doesn't use taps for its own click action.
          if (isTouchDevice && !make.onClick) {
            clickHandler = handleContextAction;
            m.on('click', layerId, clickHandler);
          }
        }
        // Click handler — independent of the context menu, so a layer can have
        // BOTH (left-click selects, right-click opens the menu).
        if (make.onClick) {
          clickHandler = (e: maplibregl.MapMouseEvent) => {
            const features = m.queryRenderedFeatures(e.point, { layers: [layerId] });
            if (features.length > 0) {
              // Marks the click as consumed so Map's background click skips it.
              (e.originalEvent as any)._layerHandled = true;
              e.originalEvent.stopPropagation();
              const feature = features[0];
              const index = feature.properties?.index ?? feature.id ?? 0;
              const point = props.points[index as number];
              if (point) {
                props.onClick!(point, { x: e.point.x, y: e.point.y });
              }
            }
          };
          m.on('click', layerId, clickHandler);
        }

        // Change cursor on hover if interactive
        if (make.onClick || make.onContextMenu) {
          m.on('mouseenter', layerId, () => {
            m.getCanvas().style.cursor = 'pointer';
          });
          m.on('mouseleave', layerId, () => {
            m.getCanvas().style.cursor = '';
          });
        }

        effectTimer.stop({ points: next.count, isUpdate: false });
      }
      made = true;
    },
  );

  onSettled(() => () => {
    const m = map();
    if (!m) return;

    const sourceId = `${props.id}-source`;
    const layerId = `${props.id}-layer`;

    if (clickHandler && m.getLayer(layerId)) {
      m.off('click', layerId, clickHandler);
    }
    if (contextMenuHandler && m.getLayer(layerId)) {
      m.off('contextmenu', layerId, contextMenuHandler);
    }

    if (m.getLayer(layerId)) {
      m.removeLayer(layerId);
    }
    if (m.getSource(sourceId)) {
      m.removeSource(sourceId);
    }
  });

  return place.mark;
}
