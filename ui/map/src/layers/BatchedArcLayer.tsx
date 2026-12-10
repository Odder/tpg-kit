import type * as maplibregl from 'maplibre-gl';
import { createEffect, createMemo, onSettled } from 'solid-js';
import { useMapContext } from '../MapContext';
import { createMade } from '../made';
import { createLayerPlace } from '../place';
import type { Coordinate } from '@tpg-kit/geo';
import { greatCircleSegments } from '@tpg-kit/geo';
import { startTimer, detectExcessiveCalls } from '@tpg-kit/base';
import { plainOf } from '../plain';

export interface ArcDefinition {
  start: Coordinate;
  end: Coordinate;
  /** Optional group identifier for styling different arc types */
  group?: string;
  /** Per-arc color (overrides group and base color) */
  color?: string;
  /** Per-arc opacity (overrides base opacity) */
  opacity?: number;
}

interface BatchedArcLayerProps {
  id: string;
  arcs: ArcDefinition[];
  color?: string;
  /** Color map for different groups - overrides base color for matching groups */
  groupColors?: Record<string, string>;
  width?: number;
  opacity?: number;
  /** Dash pattern (in line widths), e.g. [2, 2]. Solid when unset. */
  dashArray?: number[];
  /** Number of interpolated points per arc (default: 50 for performance) */
  resolution?: number;
  /**
   * When true, each arc gets at least enough points to keep the chord-to-geodesic
   * deviation sub-meter (scaled by arc length), on top of `resolution`. Use for
   * line targets that may be zoomed in tightly; leave off for dense arc batches
   * where the fixed resolution is a deliberate performance choice.
   */
  adaptive?: boolean;
}

/**
 * Generates great-circle polyline segments between two coordinates.
 *
 * Delegates to the shared {@link greatCircleSegments} helper, which handles
 * antimeridian splitting and near-pole longitude subdivision (so arcs never
 * streak the long way around the map).
 */
function generateGreatCircleArc(start: Coordinate, end: Coordinate, numPoints: number, adaptive = false): [number, number][][] {
  return greatCircleSegments(start, end, { minPoints: numPoints, adaptive });
}

/**
 * Converts multiple arcs to a GeoJSON FeatureCollection.
 *
 * Uses two strategies based on whether per-arc styling is needed:
 * 1. If arcs have individual color/opacity: creates MultiLineString per arc (for data-driven styling)
 * 2. Otherwise: groups into MultiLineString by group (for maximum batching efficiency)
 *
 * Each arc may produce multiple line segments due to antimeridian splitting.
 */
function arcsToGeoJSON(
  arcs: ArcDefinition[],
  resolution: number,
  groupColors?: Record<string, string>,
  layerId?: string,
  adaptive = false,
): GeoJSON.FeatureCollection {
  const timer = startTimer('RENDER', `BatchedArcLayer:toGeoJSON:${layerId ?? 'unknown'}`);
  // Check if any arc has per-arc styling
  const hasPerArcStyling = arcs.some((arc) => arc.color !== undefined || arc.opacity !== undefined);

  if (hasPerArcStyling) {
    // Create individual MultiLineString features for data-driven styling
    // (MultiLineString because each arc may be split at antimeridian)
    const features: GeoJSON.Feature[] = arcs.map((arc) => {
      const segments = generateGreatCircleArc(arc.start, arc.end, resolution, adaptive);
      return {
        type: 'Feature',
        geometry: {
          type: 'MultiLineString',
          coordinates: segments,
        },
        properties: {
          group: arc.group ?? 'default',
          color: arc.color ?? groupColors?.[arc.group ?? 'default'],
          opacity: arc.opacity,
        },
      };
    });

    timer.stop({ arcs: arcs.length, features: features.length, mode: 'per-arc' });
    return { type: 'FeatureCollection', features };
  }

  // Group arcs by their styling group for efficient layer rendering
  const groupedArcs = new Map<string, [number, number][][]>();

  for (const arc of arcs) {
    const group = arc.group ?? 'default';
    if (!groupedArcs.has(group)) {
      groupedArcs.set(group, []);
    }
    // Each arc returns an array of segments (due to potential antimeridian splits)
    const arcSegments = generateGreatCircleArc(arc.start, arc.end, resolution, adaptive);
    // Add all segments to the group
    for (const segment of arcSegments) {
      groupedArcs.get(group)!.push(segment);
    }
  }

  // Create one feature per group (for potential per-group styling)
  const features: GeoJSON.Feature[] = [];

  for (const [group, lines] of groupedArcs) {
    features.push({
      type: 'Feature',
      geometry: {
        type: 'MultiLineString',
        coordinates: lines,
      },
      properties: {
        group,
        color: groupColors?.[group],
      },
    });
  }

  timer.stop({ arcs: arcs.length, features: features.length, groups: groupedArcs.size, mode: 'grouped' });
  return {
    type: 'FeatureCollection',
    features,
  };
}

// Generate a signature for arcs array to detect actual changes. Includes the
// per-arc styling, not just geometry — a highlight that only flips opacities
// (same arcs, new dims) must still reach setData.
function getArcsSignature(arcs: ArcDefinition[]): string {
  if (arcs.length === 0) return '';
  // Sample arcs for large arrays to keep signature fast
  const sampleSize = Math.min(arcs.length, 50);
  const step = Math.max(1, Math.floor(arcs.length / sampleSize));
  let sig = `${arcs.length}:`;
  for (let i = 0; i < arcs.length; i += step) {
    const a = arcs[i];
    sig += `${a.start.lat.toFixed(4)},${a.start.lng.toFixed(4)}-${a.end.lat.toFixed(4)},${a.end.lng.toFixed(4)},${a.color ?? ''},${a.opacity ?? ''};`;
  }
  return sig;
}

/**
 * BatchedArcLayer renders multiple great circle arcs in a single MapLibre layer.
 *
 * This is much more performant than individual ArcLayer components because:
 * 1. Single GeoJSON source instead of N sources
 * 2. Single MapLibre layer instead of N layers
 * 3. Single WebGL draw call instead of N draw calls
 * 4. Optimized spherical interpolation (no Turf.js overhead)
 *
 * Use this when rendering many arcs (>10) for smooth performance.
 */
export function BatchedArcLayer(props: BatchedArcLayerProps) {
  const { map, isReady } = useMapContext();
  // Where this component is written among the layers: its MapLibre layers go there (src/place.ts).
  const place = createLayerPlace();
  let lastArcsSignature = '';
  // What it made, and under which id (src/made.ts): until it's made the effect also reads what only
  // making it uses, and a new id makes it again.
  const made = createMade(place, (id) => ({ source: `${id}-batched-arc-source`, layers: [`${id}-batched-arc-layer`] }));

  // Memoize GeoJSON generation - only recalculate when arcs change
  const geoJsonData = createMemo(() => {
    detectExcessiveCalls(`BatchedArcLayer:geoJsonMemo:${props.id}`, 10);
    if (props.arcs.length === 0) {
      return { type: 'FeatureCollection' as const, features: [] };
    }
    const resolution = props.resolution ?? 50;
    return arcsToGeoJSON(props.arcs, resolution, props.groupColors, props.id, props.adaptive);
  });

  createEffect(
    () => {
      const id = props.id;
      const m = map();
      if (!m || !isReady()) return { id, m: null };

      // Check if arcs actually changed before updating
      const arcs = props.arcs;
      const signature = getArcsSignature(arcs);

      // Use data-driven styling when per-arc or group styling is provided. The
      // same expressions serve both the create AND update paths — updating with
      // a bare constant used to wipe the per-arc opacity coalesce, freezing dims.
      const hasPerArcStyling = arcs.some((arc) => arc.color !== undefined || arc.opacity !== undefined);
      const hasGroupColors = props.groupColors !== undefined;

      const lineColor = hasPerArcStyling || hasGroupColors ? ['coalesce', ['get', 'color'], props.color ?? '#ffffff'] : (props.color ?? '#ffffff');

      // Support per-arc opacity when specified
      const lineOpacity = hasPerArcStyling ? ['coalesce', ['get', 'opacity'], props.opacity ?? 0.8] : (props.opacity ?? 0.8);

      // What only making the layer uses is read only until it's made, and the data only when it
      // goes to the source, so a later change to either re-runs nothing.
      const make = made.holds(m, id) ? null : { dashArray: plainOf(props.dashArray), data: geoJsonData() };
      return {
        id,
        m,
        arcs: arcs.length,
        signature,
        changed: !make && signature !== lastArcsSignature ? geoJsonData() : null,
        lineColor: lineColor as maplibregl.ExpressionSpecification | string,
        lineOpacity: lineOpacity as maplibregl.ExpressionSpecification | number,
        width: props.width ?? 2,
        make,
      };
    },
    function apply(next) {
      const effectTimer = startTimer('EFFECT', `BatchedArcLayer:update:${next.id}`);
      detectExcessiveCalls(`BatchedArcLayer:effect:${next.id}`, 10);

      if (!next.m) {
        made.lost();
        effectTimer.stop({ status: 'not_ready' });
        return;
      }
      // Another layer still holds this id: made when it lets go.
      if (made.claim(next.m, next.id, () => apply(next)) === 'waiting') return;
      const { m } = next;

      const sourceId = `${next.id}-batched-arc-source`;
      const layerId = `${next.id}-batched-arc-layer`;

      const existingSource = m.getSource(sourceId);
      if (existingSource) {
        // Only update if arcs actually changed
        const changed = next.changed ?? (next.signature !== lastArcsSignature ? next.make?.data : null);
        if (changed) {
          lastArcsSignature = next.signature;
          (existingSource as maplibregl.GeoJSONSource).setData(changed);
        }
        // Always update paint properties reactively
        if (m.getLayer(layerId)) {
          m.setPaintProperty(layerId, 'line-width', next.width);
          m.setPaintProperty(layerId, 'line-color', next.lineColor);
          m.setPaintProperty(layerId, 'line-opacity', next.lineOpacity);
        }
        effectTimer.stop({ arcs: next.arcs, isUpdate: true, skipped: !changed });
      } else if (next.make) {
        lastArcsSignature = next.signature;
        m.addSource(sourceId, {
          type: 'geojson',
          data: next.make.data,
        });

        place.add(m, {
          id: layerId,
          type: 'line',
          source: sourceId,
          paint: {
            'line-color': next.lineColor,
            'line-width': next.width,
            'line-opacity': next.lineOpacity,
            ...(next.make.dashArray ? { 'line-dasharray': next.make.dashArray } : {}),
          },
          layout: {
            'line-cap': 'round',
            'line-join': 'round',
          },
        });

        effectTimer.stop({ arcs: next.arcs, isUpdate: false });
      }
    },
  );

  // What was made comes down, under the id it was made under.
  onSettled(() => () => made.remove());

  return place.mark;
}
