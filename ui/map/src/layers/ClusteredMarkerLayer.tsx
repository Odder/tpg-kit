import type * as maplibregl from 'maplibre-gl';
import { createEffect, onSettled } from 'solid-js';
import { useMapContext } from '../MapContext';
import { createMade } from '../made';
import { createLayerPlace } from '../place';
import type { Coordinate, Point } from '@tpg-kit/geo';

// On touch a tap opens the context menu; on desktop only right-click does.
const isTouchDevice = typeof window !== 'undefined' && ('ontouchstart' in window || navigator.maxTouchPoints > 0);

interface ClusteredMarkerLayerProps {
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
      geometry: {
        type: 'Point' as const,
        coordinates: [point.lng, point.lat],
      },
      properties: {
        index,
        description: 'description' in point ? point.description : undefined,
      },
    })),
  };
}

function getPointsSignature(points: (Coordinate | Point)[]): string {
  if (points.length === 0) return '';
  const sampleSize = Math.min(points.length, 100);
  const step = Math.max(1, Math.floor(points.length / sampleSize));
  let sig = `${points.length}:`;
  for (let i = 0; i < points.length; i += step) {
    const p = points[i];
    sig += `${p.lat.toFixed(5)},${p.lng.toFixed(5)};`;
  }
  return sig;
}

export function ClusteredMarkerLayer(props: ClusteredMarkerLayerProps) {
  const { map, isReady } = useMapContext();
  // Where this component is written among the layers: its MapLibre layers go there (src/place.ts).
  const place = createLayerPlace();
  let lastPointsSignature = '';
  // What it made, and under which id, with its listeners (src/made.ts): until it's made the effect
  // also reads what only making it uses, and a new id makes it again.
  const made = createMade(place, (id) => ({ source: `${id}-source`, layers: [`${id}-clusters`, `${id}-unclustered`] }));

  createEffect(
    () => {
      const m = map();
      if (!m || !isReady()) return null;

      const id = props.id;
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
        strokeW: props.strokeWidth ?? 2,
        color: props.color,
        size: props.size ?? 6,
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
      const clusterLayerId = `${next.id}-clusters`;
      const unclusteredLayerId = `${next.id}-unclustered`;
      const { m, make, data, signature, strokeW } = next;

      const existingSource = m.getSource(sourceId);
      if (existingSource) {
        if (data && signature !== lastPointsSignature) {
          lastPointsSignature = signature;
          (existingSource as maplibregl.GeoJSONSource).setData(data);
        }
        // Update paint properties reactively
        if (m.getLayer(clusterLayerId)) {
          m.setPaintProperty(clusterLayerId, 'circle-color', next.color);
        }
        if (m.getLayer(unclusteredLayerId)) {
          m.setPaintProperty(unclusteredLayerId, 'circle-radius', next.size);
          m.setPaintProperty(unclusteredLayerId, 'circle-color', next.color);
          m.setPaintProperty(unclusteredLayerId, 'circle-stroke-width', strokeW);
          m.setPaintProperty(unclusteredLayerId, 'circle-opacity', next.opacity);
          m.setPaintProperty(unclusteredLayerId, 'circle-stroke-opacity', next.opacity);
        }
      } else if (make && data) {
        lastPointsSignature = signature;
        m.addSource(sourceId, {
          type: 'geojson',
          data,
          cluster: true,
          clusterMaxZoom: 14,
          clusterRadius: 5,
        });

        const baseOpacity = next.opacity;
        const baseSize = next.size;
        const baseStrokeW = strokeW;

        // Layer 1: Cluster circles
        place.add(m, {
          id: clusterLayerId,
          type: 'circle',
          source: sourceId,
          filter: ['has', 'point_count'],
          paint: {
            'circle-color': next.color,
            'circle-opacity': baseOpacity * 0.8,
            'circle-radius': ['step', ['get', 'point_count'], 4, 100, 6, 1000, 8, 10000, 10],
            'circle-stroke-width': 0,
            'circle-stroke-color': '#ffffff',
            'circle-stroke-opacity': baseOpacity * 0.6,
          },
        });

        // Layer 2: Unclustered points
        place.add(m, {
          id: unclusteredLayerId,
          type: 'circle',
          source: sourceId,
          filter: ['!', ['has', 'point_count']],
          paint: {
            'circle-radius': baseSize,
            'circle-color': next.color,
            'circle-opacity': baseOpacity,
            'circle-stroke-width': baseStrokeW,
            'circle-stroke-color': '#ffffff',
            'circle-stroke-opacity': baseOpacity,
          },
        });
      }

      // The listeners go on with the layers, made or found, and come off with them (src/made.ts).
      if (claim !== 'fresh' || !make) return;
      // Click on cluster → zoom in
      made.on('click', clusterLayerId, (e: maplibregl.MapMouseEvent) => {
        const features = m.queryRenderedFeatures(e.point, { layers: [clusterLayerId] });
        if (features.length === 0) return;
        const clusterId = features[0].properties?.cluster_id;
        const source = m.getSource(sourceId) as maplibregl.GeoJSONSource;
        source.getClusterExpansionZoom(clusterId).then((zoom) => {
          const coords = (features[0].geometry as GeoJSON.Point).coordinates;
          m.easeTo({ center: [coords[0], coords[1]], zoom });
        });
      });

      // Context menu handler — used for both right-click and left-click on points
      if (make.onContextMenu) {
        const handleContextAction = (e: maplibregl.MapMouseEvent) => {
          const features = m.queryRenderedFeatures(e.point, { layers: [unclusteredLayerId] });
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
        made.on('contextmenu', unclusteredLayerId, handleContextAction);
        // Desktop summons the menu via right-click only; on touch a tap opens it.
        if (isTouchDevice) {
          made.on('click', unclusteredLayerId, handleContextAction);
        }
      } else if (make.onClick) {
        made.on('click', unclusteredLayerId, (e: maplibregl.MapMouseEvent) => {
          const features = m.queryRenderedFeatures(e.point, { layers: [unclusteredLayerId] });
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

      // Cursor changes on hover
      const setCursor = () => {
        m.getCanvas().style.cursor = 'pointer';
      };
      const resetCursor = () => {
        m.getCanvas().style.cursor = '';
      };

      made.on('mouseenter', clusterLayerId, setCursor);
      made.on('mouseleave', clusterLayerId, resetCursor);

      if (make.onClick || make.onContextMenu) {
        made.on('mouseenter', unclusteredLayerId, setCursor);
        made.on('mouseleave', unclusteredLayerId, resetCursor);
      }
    },
  );

  // What was made comes down, with its listeners, under the id it was made under.
  onSettled(() => () => made.remove());

  return place.mark;
}
