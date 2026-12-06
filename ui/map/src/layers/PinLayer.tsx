/**
 * PinLayer — classic teardrop map pins, drawn with the pin shape from the
 * site logo (favicon.svg). Anchored at the tip, white-outlined for contrast
 * on the dark map. Meant for the few points that ARE a destination (targets),
 * not for dataset dots — pins read as "the place", circles read as "data".
 */
import type * as maplibregl from 'maplibre-gl';
import { createEffect, onSettled } from 'solid-js';
import { useMapContext } from '../MapContext';
import { createLayerPlace } from '../place';
import type { Coordinate } from '@tpg-kit/geo';

// The logo's pin path (favicon.svg), translated so its bounds are
// x ∈ [0, 60], y ∈ [0, 83] with the tip at (30, 83). Even-odd fill punches
// the classic hole in the head.
const PIN_PATH = 'M30 0c-17 0-30 13-30 30 0 23 30 53 30 53s30-30 30-53c0-17-13-30-30-30zm0 42a12 12 0 1 1 0-24 12 12 0 0 1 0 24z';
const PIN_W = 60;
const PIN_H = 83;

function makePinImage(color: string, displayHeightPx: number): { image: ImageData; pixelRatio: number } {
  const pixelRatio = 2;
  const scale = (displayHeightPx * pixelRatio) / PIN_H;
  const w = Math.ceil(PIN_W * scale);
  const h = Math.ceil(PIN_H * scale);
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  ctx.scale(scale, scale);
  const path = new Path2D(PIN_PATH);
  ctx.fillStyle = color;
  ctx.fill(path, 'evenodd');
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 3;
  ctx.stroke(path);
  return { image: ctx.getImageData(0, 0, w, h), pixelRatio };
}

function toGeoJSON(points: Coordinate[]) {
  return {
    type: 'FeatureCollection' as const,
    features: points.map((point, index) => ({
      type: 'Feature' as const,
      id: index,
      geometry: { type: 'Point' as const, coordinates: [point.lng, point.lat] },
      properties: { index },
    })),
  };
}

interface PinLayerProps {
  id: string;
  points: Coordinate[];
  color: string;
  /** Rendered pin height in CSS pixels (default 34). */
  height?: number;
}

export function PinLayer(props: PinLayerProps) {
  const { map, isReady } = useMapContext();
  // Where this component is written among the layers: its MapLibre layers go there (src/place.ts).
  const place = createLayerPlace();
  let lastSignature = '';

  createEffect(
    () => {
      const m = map();
      if (!m || !isReady()) return null;
      // The points are read here, where the reads are tracked (a store's too). Pins are few, so the
      // GeoJSON is built every run.
      const points = props.points;
      return {
        m,
        id: props.id,
        color: props.color,
        height: props.height ?? 34,
        signature: points.map((p) => `${p.lat.toFixed(6)},${p.lng.toFixed(6)}`).join('|'),
        data: toGeoJSON(points),
      };
    },
    (next) => {
      if (!next) return;
      const { m, data, signature } = next;

      const sourceId = `${next.id}-source`;
      const layerId = `${next.id}-layer`;
      const imageId = `pin-${next.color}-${next.height}`;

      if (!m.hasImage(imageId)) {
        const { image, pixelRatio } = makePinImage(next.color, next.height);
        m.addImage(imageId, image, { pixelRatio });
      }

      const existingSource = m.getSource(sourceId);
      if (existingSource) {
        if (signature !== lastSignature) {
          lastSignature = signature;
          (existingSource as maplibregl.GeoJSONSource).setData(data);
        }
        if (m.getLayer(layerId)) {
          m.setLayoutProperty(layerId, 'icon-image', imageId);
        }
      } else {
        lastSignature = signature;
        m.addSource(sourceId, { type: 'geojson', data });
        place.add(m, {
          id: layerId,
          type: 'symbol',
          source: sourceId,
          layout: {
            'icon-image': imageId,
            'icon-anchor': 'bottom',
            'icon-allow-overlap': true,
            'icon-ignore-placement': true,
          },
        });
      }
    },
  );

  onSettled(() => () => {
    const m = map();
    if (!m) return;
    const sourceId = `${props.id}-source`;
    const layerId = `${props.id}-layer`;
    if (m.getLayer(layerId)) m.removeLayer(layerId);
    if (m.getSource(sourceId)) m.removeSource(sourceId);
  });

  return place.mark;
}
