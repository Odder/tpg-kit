// The chain on the map: one numbered stop per meeting (where two neighbours in
// the chain crossed paths), joined by great-circle arcs. Each arc is one
// person's own trip — both its ends are places they guessed.

import type * as maplibregl from 'maplibre-gl';
import { createEffect, onSettled } from 'solid-js';
import { createLayerPlace, useMapContext } from '@tpg-kit/map';
import { greatCircleSegments, type Coordinate } from '@tpg-kit/geo';

interface Props {
  id: string;
  stops: Coordinate[];
  color: string;
}

export function ChainLayer(props: Props) {
  const { map, isReady } = useMapContext();
  // Where this component is written among the map's layers: its three go there, lowest first.
  const place = createLayerPlace();
  const sourceId = () => `${props.id}-source`;
  const layers = () => [`${props.id}-arcs`, `${props.id}-stops`, `${props.id}-labels`];

  const data = (): GeoJSON.FeatureCollection => {
    const features: GeoJSON.Feature[] = [];
    props.stops.forEach((s, i) => {
      if (i > 0) {
        features.push({
          type: 'Feature',
          geometry: { type: 'MultiLineString', coordinates: greatCircleSegments(props.stops[i - 1], s, { minPoints: 64 }) },
          properties: {},
        });
      }
      features.push({
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [s.lng, s.lat] },
        properties: { label: String(i + 1) },
      });
    });
    return { type: 'FeatureCollection', features };
  };

  // One effect in two halves, as @tpg-kit/map's layers are written: the first reads the map and the
  // props, the second makes the source and its layers when they aren't there and hands the source
  // its data when they are. The teardown is below.
  createEffect(
    () => {
      const m = map();
      if (!m || !isReady()) return null;
      return { m, source: sourceId(), layers: layers(), fc: data(), color: props.color };
    },
    (next) => {
      if (!next) return;
      const { m, source, fc, color } = next;
      const src = m.getSource(source) as maplibregl.GeoJSONSource | undefined;
      if (src) {
        src.setData(fc);
        return;
      }
      m.addSource(source, { type: 'geojson', data: fc });
      const [arcs, stops, labels] = next.layers;
      place.add(m, {
        id: arcs,
        type: 'line',
        source,
        filter: ['==', ['geometry-type'], 'LineString'],
        paint: { 'line-color': color, 'line-width': 2, 'line-opacity': 0.8, 'line-dasharray': [2, 1.5] },
      });
      place.add(m, {
        id: stops,
        type: 'circle',
        source,
        filter: ['==', ['geometry-type'], 'Point'],
        paint: {
          'circle-radius': 9,
          'circle-color': color,
          'circle-stroke-color': '#0f0f1a',
          'circle-stroke-width': 2,
        },
      });
      place.add(m, {
        id: labels,
        type: 'symbol',
        source,
        filter: ['==', ['geometry-type'], 'Point'],
        layout: {
          'text-field': ['get', 'label'],
          'text-size': 11,
          'text-allow-overlap': true,
          'text-ignore-placement': true,
        },
        paint: { 'text-color': '#0f0f1a' },
      });
    },
  );

  onSettled(() => () => {
    const m = map();
    if (!m) return;
    for (const l of layers()) if (m.getLayer(l)) m.removeLayer(l);
    if (m.getSource(sourceId())) m.removeSource(sourceId());
  });

  return place.mark;
}
