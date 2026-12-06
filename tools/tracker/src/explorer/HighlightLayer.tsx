// Rings over the submissions being pointed at: a hovered player's or round's
// dots, the dot under the cursor, the one picked. A small GeoJSON source of its
// own, so hovering never touches the big submissions layer.

import type * as maplibregl from 'maplibre-gl';
import { createEffect, createMemo, onSettled } from 'solid-js';
import { createLayerPlace, useMapContext } from '@tpg-kit/map';

export interface Mark {
  lat: number;
  lng: number;
  colour: string;
}

interface Props {
  /** Dots to ring (a hovered player or round). */
  marks: Mark[];
  /** The dot under the cursor or picked: ringed larger. */
  focus: Mark[];
}

const SOURCE = 'explorer-highlight';
const RING = 'explorer-highlight-ring';
const FOCUS = 'explorer-highlight-focus';

type Expr = maplibregl.ExpressionSpecification;

export function HighlightLayer(props: Props) {
  const { map, isReady } = useMapContext();
  // Where this component is written among the map's layers: its two go there, the rings under the focus.
  const place = createLayerPlace();

  const data = createMemo<GeoJSON.FeatureCollection>(() => ({
    type: 'FeatureCollection',
    features: [
      ...props.marks.map((p) => ({
        type: 'Feature' as const,
        geometry: { type: 'Point' as const, coordinates: [p.lng, p.lat] },
        properties: { c: p.colour, f: 0 },
      })),
      ...props.focus.map((p) => ({
        type: 'Feature' as const,
        geometry: { type: 'Point' as const, coordinates: [p.lng, p.lat] },
        properties: { c: p.colour, f: 1 },
      })),
    ],
  }));

  // One effect in two halves, as @tpg-kit/map's layers are written: the first reads the map and the
  // marks, the second makes the source and its two layers when they aren't there and hands the
  // source its data when they are. The teardown is below.
  createEffect(
    () => {
      const m = map();
      return m && isReady() ? { m, fc: data() } : null;
    },
    (next) => {
      if (!next) return;
      const { m, fc } = next;
      const src = m.getSource(SOURCE) as maplibregl.GeoJSONSource | undefined;
      if (src) {
        src.setData(fc);
        return;
      }
      m.addSource(SOURCE, { type: 'geojson', data: fc });
      place.add(m, {
        id: RING,
        type: 'circle',
        source: SOURCE,
        filter: ['==', ['get', 'f'], 0],
        paint: {
          'circle-color': ['get', 'c'],
          'circle-radius': ['interpolate', ['linear'], ['zoom'], 0, 3.5, 4, 4.5, 10, 6.5, 16, 8.5] as Expr,
          'circle-stroke-color': '#ffffff',
          'circle-stroke-width': 1.5,
        },
      });
      place.add(m, {
        id: FOCUS,
        type: 'circle',
        source: SOURCE,
        filter: ['==', ['get', 'f'], 1],
        paint: {
          'circle-color': ['get', 'c'],
          'circle-radius': ['interpolate', ['linear'], ['zoom'], 0, 5.5, 4, 6.5, 10, 8.5, 16, 10.5] as Expr,
          'circle-stroke-color': '#ffffff',
          'circle-stroke-width': 2.5,
        },
      });
    },
  );

  onSettled(() => () => {
    const m = map();
    if (!m) return;
    for (const id of [FOCUS, RING]) if (m.getLayer(id)) m.removeLayer(id);
    if (m.getSource(SOURCE)) m.removeSource(SOURCE);
  });

  return place.mark;
}
