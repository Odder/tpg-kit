import type * as maplibregl from 'maplibre-gl';
import { createEffect, createMemo, onSettled } from 'solid-js';
import { useMapContext } from '../MapContext';
import { createLayerPlace } from '../place';
import type { Point } from '@tpg-kit/geo';
import { startTimer, detectExcessiveCalls } from '@tpg-kit/base';

const MOBILE_HIT_PAD = 4;
const isTouchDevice = typeof window !== 'undefined' && ('ontouchstart' in window || navigator.maxTouchPoints > 0);

export interface CircleGroup {
  /** Unique identifier for this group */
  id: string;
  /** Points to render in this group */
  points: Point[];
  /** Color for all points in this group */
  color: string;
  /** Optional opacity override for this group (default: use layer opacity) */
  opacity?: number;
}

interface BatchedCircleLayerProps {
  id: string;
  /** Groups of points, each with their own color */
  groups: CircleGroup[];
  /** Base opacity for all circles (can be overridden per-group) */
  opacity?: number;
  /** Minimum radius in pixels (default: 4) */
  minPixelRadius?: number;
  /** Stroke width in pixels (default: 1) */
  strokeWidth?: number;
  /** Called when a point is clicked */
  onClick?: (point: Point, groupId: string, screenPos: { x: number; y: number }) => void;
  /** Called when a point is right-clicked */
  onContextMenu?: (point: Point, groupId: string, screenPos: { x: number; y: number }) => void;
}

/**
 * Converts groups of points to a single GeoJSON FeatureCollection with per-point styling.
 */
function groupsToGeoJSON(groups: CircleGroup[], layerId: string): GeoJSON.FeatureCollection {
  const timer = startTimer('RENDER', `BatchedCircleLayer:toGeoJSON:${layerId}`);
  const features: GeoJSON.Feature[] = [];

  let totalPoints = 0;
  for (const group of groups) {
    for (let i = 0; i < group.points.length; i++) {
      const point = group.points[i];
      features.push({
        type: 'Feature',
        geometry: {
          type: 'Point',
          coordinates: [point.lng, point.lat],
        },
        properties: {
          groupId: group.id,
          pointIndex: i,
          color: group.color,
          opacity: group.opacity,
          description: point.description ?? '',
        },
      });
      totalPoints++;
    }
  }

  timer.stop({ groups: groups.length, points: totalPoints });

  return { type: 'FeatureCollection', features };
}

/**
 * BatchedCircleLayer renders multiple groups of circles in a single MapLibre layer.
 *
 * This is much more performant than individual CircleLayer components because:
 * 1. Single GeoJSON source instead of N sources
 * 2. Single MapLibre layer instead of N layers
 * 3. Single WebGL draw call instead of N draw calls
 * 4. Data-driven styling for per-group colors
 *
 * Use this when rendering points from multiple players/teams with different colors.
 */
export function BatchedCircleLayer(props: BatchedCircleLayerProps) {
  const { map, isReady } = useMapContext();
  // Where this component is written among the layers: its MapLibre layers go there (src/place.ts).
  const place = createLayerPlace();
  let clickHandler: ((e: maplibregl.MapMouseEvent) => void) | null = null;
  let contextMenuHandler: ((e: maplibregl.MapMouseEvent) => void) | null = null;
  // Whether the last run found the layer or made it: until then the effect also reads what only
  // making it uses.
  let made = false;

  // Memoize GeoJSON generation
  const geoJsonData = createMemo(() => {
    detectExcessiveCalls(`BatchedCircleLayer:geoJsonMemo:${props.id}`, 10);
    if (props.groups.length === 0 || props.groups.every((g) => g.points.length === 0)) {
      return { type: 'FeatureCollection' as const, features: [] };
    }
    return groupsToGeoJSON(props.groups, props.id);
  });

  // Create a lookup map for finding points by group and index
  const pointLookup = createMemo(() => {
    const lookup = new Map<string, Map<number, Point>>();
    for (const group of props.groups) {
      const groupMap = new Map<number, Point>();
      group.points.forEach((point, index) => {
        groupMap.set(index, point);
      });
      lookup.set(group.id, groupMap);
    }
    return lookup;
  });

  createEffect(
    () => {
      const id = props.id;
      const m = map();
      if (!m || !isReady()) return { id, m: null };

      const isInteractive = !!(props.onClick || props.onContextMenu);
      const hitPad = isTouchDevice && isInteractive ? MOBILE_HIT_PAD : 0;
      const baseStrokeW = props.strokeWidth ?? 1;
      return {
        id,
        m,
        data: geoJsonData(),
        minRadius: props.minPixelRadius ?? 4,
        strokeW: hitPad > 0 ? Math.max(baseStrokeW, hitPad) : baseStrokeW,
        strokeOpacity: hitPad > 0 && baseStrokeW === 0 ? 0 : 0.8,
        // What only making the layer uses is read only until it's made, so a later change to it
        // re-runs nothing.
        make: made ? null : { opacity: props.opacity ?? 1, onContextMenu: !!props.onContextMenu, onClick: !!props.onClick },
      };
    },
    (next) => {
      const effectTimer = startTimer('EFFECT', `BatchedCircleLayer:update:${next.id}`);
      detectExcessiveCalls(`BatchedCircleLayer:effect:${next.id}`, 10);

      if (!next.m) {
        made = false;
        effectTimer.stop({ status: 'not_ready' });
        return;
      }

      const sourceId = `${next.id}-batched-circle-source`;
      const layerId = `${next.id}-batched-circle-layer`;
      const { m, make, data, minRadius, strokeW, strokeOpacity } = next;

      const existingSource = m.getSource(sourceId);
      if (existingSource) {
        const updateTimer = startTimer('RENDER', `BatchedCircleLayer:setData:${next.id}`);
        (existingSource as maplibregl.GeoJSONSource).setData(data);
        updateTimer.stop({ features: data.features.length });
        // Update paint properties reactively
        if (m.getLayer(layerId)) {
          m.setPaintProperty(layerId, 'circle-radius', ['interpolate', ['linear'], ['zoom'], 0, minRadius, 8, minRadius, 12, minRadius + 2, 16, minRadius + 4]);
          m.setPaintProperty(layerId, 'circle-stroke-width', strokeW);
          m.setPaintProperty(layerId, 'circle-stroke-opacity', strokeOpacity);
        }
        effectTimer.stop({ features: data.features.length, isUpdate: true });
      } else if (make) {
        m.addSource(sourceId, {
          type: 'geojson',
          data,
        });

        // Data-driven styling for per-point colors and opacity
        place.add(m, {
          id: layerId,
          type: 'circle',
          source: sourceId,
          paint: {
            'circle-radius': ['interpolate', ['linear'], ['zoom'], 0, minRadius, 8, minRadius, 12, minRadius + 2, 16, minRadius + 4],
            'circle-color': ['get', 'color'],
            'circle-opacity': ['coalesce', ['get', 'opacity'], make.opacity],
            'circle-stroke-width': strokeW,
            'circle-stroke-color': ['get', 'color'],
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
              const groupId = feature.properties?.groupId as string;
              const pointIndex = feature.properties?.pointIndex as number;
              const lookup = pointLookup();
              const point = lookup.get(groupId)?.get(pointIndex);
              if (point) {
                props.onContextMenu!(point, groupId, { x: e.originalEvent.clientX, y: e.originalEvent.clientY });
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
              const groupId = feature.properties?.groupId as string;
              const pointIndex = feature.properties?.pointIndex as number;
              const lookup = pointLookup();
              const point = lookup.get(groupId)?.get(pointIndex);
              if (point) {
                props.onClick!(point, groupId, { x: e.point.x, y: e.point.y });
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

        effectTimer.stop({ features: data.features.length, isUpdate: false });
      }
      made = true;
    },
  );

  onSettled(() => () => {
    const m = map();
    if (!m) return;

    const sourceId = `${props.id}-batched-circle-source`;
    const layerId = `${props.id}-batched-circle-layer`;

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
