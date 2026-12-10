import type * as maplibregl from 'maplibre-gl';
import { createEffect, onSettled } from 'solid-js';
import { useMapContext } from '../MapContext';
import { createLayerPlace } from '../place';
import { plainOf } from '../plain';

interface ContourLayerProps {
  id: string;
  data: GeoJSON.FeatureCollection;
  /** Opacity of the enclosed-area wash (default 0.2). Use a low value for
   *  hemisphere-scale loci where a strong fill would drown the basemap. */
  fillOpacity?: number;
}

/**
 * Ensure closed LineStrings have a corresponding Polygon for fill rendering.
 * If Polygon features already exist (e.g. from WASM with holes), they are
 * kept as-is and no duplicate is created.
 */
function withPolygonFills(data: GeoJSON.FeatureCollection): GeoJSON.FeatureCollection {
  const hasPolygons = data.features.some((f) => f.geometry.type === 'Polygon');
  if (hasPolygons) return data; // Already has fill polygons (WASM path with holes)

  const extra: GeoJSON.Feature[] = [];
  for (const f of data.features) {
    if (f.geometry.type !== 'LineString') continue;
    const coords = (f.geometry as GeoJSON.LineString).coordinates;
    if (coords.length < 4) continue;
    const first = coords[0];
    const last = coords[coords.length - 1];
    if (Math.abs(first[0] - last[0]) < 0.001 && Math.abs(first[1] - last[1]) < 0.001) {
      extra.push({
        type: 'Feature',
        geometry: { type: 'Polygon', coordinates: [coords] },
        properties: f.properties,
      });
    }
  }
  return { type: 'FeatureCollection', features: [...extra, ...data.features] };
}

export function ContourLayer(props: ContourLayerProps) {
  const { map, isReady } = useMapContext();
  // Where this component is written among the layers: its MapLibre layers go there (src/place.ts).
  const place = createLayerPlace();

  createEffect(
    () => {
      const m = map();
      if (!m || !isReady()) return null;
      // The data is handed on as it is: plain, or a store read whole here, where the reads are tracked.
      return { m, id: props.id, data: plainOf(props.data), fillOpacity: props.fillOpacity ?? 0.2 };
    },
    (next) => {
      if (!next) return;
      const { m } = next;

      const sourceId = `${next.id}-source`;
      const fillLayerId = `${next.id}-fill`;
      const lineLayerId = `${next.id}-line`;
      const labelLayerId = `${next.id}-label`;

      const data = withPolygonFills(next.data);

      const existingSource = m.getSource(sourceId);
      if (existingSource) {
        (existingSource as maplibregl.GeoJSONSource).setData(data);
        if (m.getLayer(fillLayerId)) {
          m.setPaintProperty(fillLayerId, 'fill-opacity', next.fillOpacity);
        }
      } else {
        m.addSource(sourceId, {
          type: 'geojson',
          data,
        });

        place.add(m, {
          id: fillLayerId,
          type: 'fill',
          source: sourceId,
          filter: ['==', ['geometry-type'], 'Polygon'],
          paint: {
            'fill-color': ['get', 'color'],
            'fill-opacity': next.fillOpacity,
          },
        });

        place.add(m, {
          id: lineLayerId,
          type: 'line',
          source: sourceId,
          filter: ['==', ['geometry-type'], 'LineString'],
          paint: {
            'line-color': ['get', 'color'],
            'line-width': 2,
            'line-opacity': 0.9,
          },
        });

        place.add(m, {
          id: labelLayerId,
          type: 'symbol',
          source: sourceId,
          filter: ['==', ['geometry-type'], 'LineString'],
          layout: {
            'symbol-placement': 'line',
            'text-field': ['get', 'label'],
            'text-size': 11,
            'text-offset': [0, -0.8],
            'text-allow-overlap': false,
            'symbol-spacing': 300,
          },
          paint: {
            'text-color': ['get', 'color'],
            'text-halo-color': 'rgba(0, 0, 0, 0.8)',
            'text-halo-width': 1.5,
          },
        });
      }
    },
  );

  onSettled(() => () => {
    const m = map();
    if (!m) return;

    const sourceId = `${props.id}-source`;
    const fillLayerId = `${props.id}-fill`;
    const lineLayerId = `${props.id}-line`;
    const labelLayerId = `${props.id}-label`;

    [labelLayerId, lineLayerId, fillLayerId].forEach((id) => {
      if (m.getLayer(id)) m.removeLayer(id);
    });
    if (m.getSource(sourceId)) m.removeSource(sourceId);
  });

  return place.mark;
}
