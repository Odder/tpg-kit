// The chain on the map: one numbered stop per meeting (where two neighbours in
// the chain crossed paths), joined by great-circle arcs. Each arc is one
// person's own trip — both its ends are places they guessed.

import type * as maplibregl from 'maplibre-gl';
import { createEffect, onCleanup } from 'solid-js';
import { useMapContext } from '@tpg-kit/map';
import { greatCircleSegments, type Coordinate } from '@tpg-kit/geo';

interface Props {
  id: string;
  stops: Coordinate[];
  color: string;
}

export function ChainLayer(props: Props) {
  const { map, isReady } = useMapContext();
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

  createEffect(() => {
    const m = map();
    if (!m || !isReady()) return;
    const fc = data();
    const src = m.getSource(sourceId()) as maplibregl.GeoJSONSource | undefined;
    if (src) {
      src.setData(fc);
      return;
    }
    m.addSource(sourceId(), { type: 'geojson', data: fc });
    const [arcs, stops, labels] = layers();
    m.addLayer({
      id: arcs,
      type: 'line',
      source: sourceId(),
      filter: ['==', ['geometry-type'], 'LineString'],
      paint: { 'line-color': props.color, 'line-width': 2, 'line-opacity': 0.8, 'line-dasharray': [2, 1.5] },
    });
    m.addLayer({
      id: stops,
      type: 'circle',
      source: sourceId(),
      filter: ['==', ['geometry-type'], 'Point'],
      paint: {
        'circle-radius': 9,
        'circle-color': props.color,
        'circle-stroke-color': '#0f0f1a',
        'circle-stroke-width': 2,
      },
    });
    m.addLayer({
      id: labels,
      type: 'symbol',
      source: sourceId(),
      filter: ['==', ['geometry-type'], 'Point'],
      layout: {
        'text-field': ['get', 'label'],
        'text-size': 11,
        'text-allow-overlap': true,
        'text-ignore-placement': true,
      },
      paint: { 'text-color': '#0f0f1a' },
    });
  });

  onCleanup(() => {
    const m = map();
    if (!m) return;
    for (const l of layers()) if (m.getLayer(l)) m.removeLayer(l);
    if (m.getSource(sourceId())) m.removeSource(sourceId());
  });

  return null;
}
