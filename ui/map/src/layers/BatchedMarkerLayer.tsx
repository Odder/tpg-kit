import type * as maplibregl from 'maplibre-gl';
import { createEffect, createMemo, onSettled } from 'solid-js';
import { useMapContext } from '../MapContext';
import { createLayerPlace } from '../place';
import type { Coordinate, Point } from '@tpg-kit/geo';
import { startTimer, detectExcessiveCalls } from '@tpg-kit/base';

// On touch a tap opens the context menu; on desktop only right-click does.
const isTouchDevice = typeof window !== 'undefined' && ('ontouchstart' in window || navigator.maxTouchPoints > 0);

export interface MarkerDefinition {
  /** Unique identifier for this marker (for click handling) */
  id: string;
  /** The point location */
  point: Coordinate | Point;
  /** Marker color */
  color: string;
  /** Marker size in pixels (default: 6) */
  size?: number;
  /** Marker opacity (default: use layer opacity) */
  opacity?: number;
  /** Stroke color override (default: white) — e.g. a status accent. */
  strokeColor?: string;
  /** Draw only the ring (no fill) — e.g. a secondary "scored here" spot. */
  hollow?: boolean;
  /** Optional group for filtering/categorization */
  group?: string;
}

interface BatchedMarkerLayerProps {
  id: string;
  /** Array of marker definitions */
  markers: MarkerDefinition[];
  /** Base opacity for all markers (can be overridden per-marker) */
  opacity?: number;
  /** Default size for markers without explicit size (default: 6) */
  defaultSize?: number;
  /** Stroke width in pixels (default: 2) */
  strokeWidth?: number;
  /** Called when a marker is clicked */
  onClick?: (marker: MarkerDefinition, screenPos: { x: number; y: number }) => void;
  /** Called when a marker is right-clicked */
  onContextMenu?: (marker: MarkerDefinition, screenPos: { x: number; y: number }) => void;
}

/**
 * Converts markers to a GeoJSON FeatureCollection with per-marker styling.
 */
function markersToGeoJSON(markers: MarkerDefinition[], defaultSize: number, layerId?: string): GeoJSON.FeatureCollection {
  const timer = startTimer('RENDER', `BatchedMarkerLayer:toGeoJSON:${layerId ?? 'unknown'}`);
  const features = markers.map((marker, index) => ({
    type: 'Feature' as const,
    geometry: {
      type: 'Point' as const,
      coordinates: [marker.point.lng, marker.point.lat],
    },
    properties: {
      index,
      markerId: marker.id,
      color: marker.color,
      size: marker.size ?? defaultSize,
      opacity: marker.opacity,
      strokeColor: marker.strokeColor,
      hollow: marker.hollow ?? false,
      group: marker.group,
    },
  }));
  timer.stop({ markers: markers.length });
  return {
    type: 'FeatureCollection',
    features,
  };
}

/**
 * BatchedMarkerLayer renders multiple markers (highlighted points) in a single MapLibre layer.
 *
 * Unlike BatchedCircleLayer (for dataset points), this component:
 * - Uses fixed sizes (not zoom-scaled)
 * - Has white stroke (marker style)
 * - Supports per-marker size
 *
 * Use this for rendering result markers (point A, point B, midpoints) from multiple teams.
 */
export function BatchedMarkerLayer(props: BatchedMarkerLayerProps) {
  const { map, isReady } = useMapContext();
  // Where this component is written among the layers: its MapLibre layers go there (src/place.ts).
  const place = createLayerPlace();
  let clickHandler: ((e: maplibregl.MapMouseEvent) => void) | null = null;
  let contextMenuHandler: ((e: maplibregl.MapMouseEvent) => void) | null = null;

  const defaultSize = () => props.defaultSize ?? 6;
  // Whether the last run found the layer or made it: until then the effect also reads what only
  // making it uses.
  let made = false;

  // Memoize GeoJSON generation
  const geoJsonData = createMemo(() => {
    detectExcessiveCalls(`BatchedMarkerLayer:geoJsonMemo:${props.id}`, 10);
    if (props.markers.length === 0) {
      return { type: 'FeatureCollection' as const, features: [] };
    }
    return markersToGeoJSON(props.markers, defaultSize(), props.id);
  });

  // Create a lookup map for finding markers by index
  const markerLookup = createMemo(() => {
    const lookup = new Map<number, MarkerDefinition>();
    props.markers.forEach((marker, index) => {
      lookup.set(index, marker);
    });
    return lookup;
  });

  createEffect(
    () => {
      const id = props.id;
      const m = map();
      if (!m || !isReady()) return { id, m: null };
      return {
        id,
        m,
        data: geoJsonData(),
        strokeW: props.strokeWidth ?? 2,
        markers: props.markers.length,
        // What only making the layer uses is read only until it's made, so a later change to it
        // re-runs nothing.
        make: made ? null : { opacity: props.opacity ?? 1, onContextMenu: !!props.onContextMenu, onClick: !!props.onClick },
      };
    },
    (next) => {
      const effectTimer = startTimer('EFFECT', `BatchedMarkerLayer:update:${next.id}`);
      detectExcessiveCalls(`BatchedMarkerLayer:effect:${next.id}`, 10);

      if (!next.m) {
        made = false;
        effectTimer.stop({ status: 'not_ready' });
        return;
      }

      const sourceId = `${next.id}-batched-marker-source`;
      const layerId = `${next.id}-batched-marker-layer`;
      const { m, make, data, strokeW } = next;

      const existingSource = m.getSource(sourceId);
      if (existingSource) {
        (existingSource as maplibregl.GeoJSONSource).setData(data);
        // Update paint properties reactively
        if (m.getLayer(layerId)) {
          m.setPaintProperty(layerId, 'circle-stroke-width', strokeW);
        }
        effectTimer.stop({ markers: next.markers, isUpdate: true });
      } else if (make) {
        m.addSource(sourceId, {
          type: 'geojson',
          data,
        });

        // Data-driven styling for per-marker colors, sizes, and opacity
        place.add(m, {
          id: layerId,
          type: 'circle',
          source: sourceId,
          paint: {
            'circle-radius': ['get', 'size'],
            'circle-color': ['get', 'color'],
            'circle-opacity': ['case', ['get', 'hollow'], 0, ['coalesce', ['get', 'opacity'], make.opacity]],
            'circle-stroke-width': strokeW,
            'circle-stroke-color': ['coalesce', ['get', 'strokeColor'], '#ffffff'],
            'circle-stroke-opacity': ['coalesce', ['get', 'opacity'], make.opacity],
          },
        });

        // Context menu handler. When no onClick is given, it also serves taps on
        // touch devices; with BOTH handlers, click → onClick and right-click →
        // onContextMenu register independently.
        if (make.onContextMenu) {
          const handleContextAction = (e: maplibregl.MapMouseEvent) => {
            const features = m.queryRenderedFeatures(e.point, { layers: [layerId] });
            if (features.length > 0) {
              (e.originalEvent as any)._layerHandled = true;
              const feature = features[0];
              const index = feature.properties?.index as number;
              const marker = markerLookup().get(index);
              if (marker) {
                props.onContextMenu!(marker, { x: e.originalEvent.clientX, y: e.originalEvent.clientY });
              }
            }
          };
          contextMenuHandler = handleContextAction;
          m.on('contextmenu', layerId, contextMenuHandler);
          // Desktop summons the menu via right-click only; on touch a tap opens it
          // (unless a click handler exists — then the tap goes to onClick below).
          if (isTouchDevice && !make.onClick) {
            clickHandler = handleContextAction;
            m.on('click', layerId, clickHandler);
          }
        }
        if (make.onClick) {
          clickHandler = (e: maplibregl.MapMouseEvent) => {
            const features = m.queryRenderedFeatures(e.point, { layers: [layerId] });
            if (features.length > 0) {
              // Marks the click as consumed for map-level "background click"
              // listeners (maplibre still dispatches to them regardless).
              (e.originalEvent as any)._layerHandled = true;
              e.originalEvent.stopPropagation();
              const feature = features[0];
              const index = feature.properties?.index as number;
              const marker = markerLookup().get(index);
              if (marker) {
                props.onClick!(marker, { x: e.point.x, y: e.point.y });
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

        effectTimer.stop({ markers: next.markers, isUpdate: false });
      }
      made = true;
    },
  );

  onSettled(() => () => {
    const m = map();
    if (!m) return;

    const sourceId = `${props.id}-batched-marker-source`;
    const layerId = `${props.id}-batched-marker-layer`;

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
