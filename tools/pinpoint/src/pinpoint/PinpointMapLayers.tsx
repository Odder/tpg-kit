/**
 * Map-side visuals for Pinpoint: draggable landmark markers, the solved
 * camera marker, and the "show the work" geometry (sight-line rays, the
 * inscribed-angle construction arcs, the FOV wedge, the 2-landmark locus).
 */

import { createEffect, onCleanup } from 'solid-js';
import * as maplibregl from 'maplibre-gl';
import { useMapContext } from '@tpg-kit/map';
import type { Coordinate } from '@tpg-kit/base';
import type { PinpointSolution } from '@tpg-kit/pinpoint';
import type { Landmark } from './types';

interface PinpointMapLayersProps {
  landmarks: Landmark[];
  selectedId: string | null;
  solution: PinpointSolution | null;
  /**
   * 80% search cones for photo-placed landmarks awaiting a map position.
   * `estimate` = from the photo's GPS + compass, before anything is solved.
   */
  searchCones: Array<{ id: string; color: string; polygon: Coordinate[]; estimate: boolean }>;
  /** The view wedge guessed from the photo's GPS + compass (pre-solve only). */
  compassWedge: Coordinate[] | null;
  exifGps: Coordinate | null;
  showRays: boolean;
  showArcs: boolean;
  showWedge: boolean;
  onMoveLandmark: (id: string, coord: Coordinate) => void;
  onSelect: (id: string) => void;
}

const SOURCE_ID = 'pinpoint-work-source';
const CAMERA_COLOR = '#ef4444';
/** The photo's own GPS tag — its marker, and the compass guess drawn from it. */
const EXIF_GPS_COLOR = '#22c55e';

const CAMERA_SVG = `
<svg width="16" height="16" fill="none" stroke="white" stroke-width="2" viewBox="0 0 24 24">
  <path stroke-linecap="round" stroke-linejoin="round" d="M3 9a2 2 0 012-2h.93a2 2 0 001.664-.89l.812-1.22A2 2 0 0110.07 4h3.86a2 2 0 011.664.89l.812 1.22A2 2 0 0018.07 7H19a2 2 0 012 2v9a2 2 0 01-2 2H5a2 2 0 01-2-2V9z"/>
  <path stroke-linecap="round" stroke-linejoin="round" d="M15 13a3 3 0 11-6 0 3 3 0 016 0z"/>
</svg>`;

type LineFeature = GeoJSON.Feature<GeoJSON.LineString, { kind: string; color?: string }>;
type PolyFeature = GeoJSON.Feature<GeoJSON.Polygon, { kind: string }>;

function lineFeature(path: Coordinate[], kind: string, color?: string): LineFeature {
  return {
    type: 'Feature',
    geometry: { type: 'LineString', coordinates: path.map((p) => [p.lng, p.lat]) },
    properties: { kind, color },
  };
}

export function PinpointMapLayers(props: PinpointMapLayersProps) {
  const { map, isReady } = useMapContext();
  const markers = new globalThis.Map<string, maplibregl.Marker>();
  let cameraMarker: maplibregl.Marker | null = null;
  let gpsMarker: maplibregl.Marker | null = null;

  function buildWorkGeoJSON(): GeoJSON.FeatureCollection {
    const features: (LineFeature | PolyFeature)[] = [];
    if (props.showWedge && props.compassWedge && props.compassWedge.length > 3) {
      features.push({
        type: 'Feature',
        geometry: { type: 'Polygon', coordinates: [props.compassWedge.map((p) => [p.lng, p.lat])] },
        properties: { kind: 'compass-wedge' },
      });
    }
    for (const cone of props.searchCones) {
      features.push({
        type: 'Feature',
        geometry: { type: 'Polygon', coordinates: [cone.polygon.map((p) => [p.lng, p.lat])] },
        properties: { kind: cone.estimate ? 'cone-estimate' : 'cone', color: cone.color } as PolyFeature['properties'] & {
          color: string;
        },
      });
    }
    const sol = props.solution;
    if (sol?.status === 'locus') {
      features.push(lineFeature(sol.arc.path, 'locus'));
    }
    if (sol?.status === 'solved') {
      if (props.showWedge && sol.fovWedge.length > 3) {
        features.push({
          type: 'Feature',
          geometry: {
            type: 'Polygon',
            coordinates: [sol.fovWedge.map((p) => [p.lng, p.lat])],
          },
          properties: { kind: 'wedge' },
        });
      }
      if (props.showArcs) {
        for (const arc of sol.arcs) {
          if (arc.path.length > 1) features.push(lineFeature(arc.path, 'arc'));
        }
      }
      if (props.showRays) {
        for (const ray of sol.rays) {
          const lm = props.landmarks.find((l) => l.id === ray.id);
          features.push(lineFeature(ray.path, 'ray', lm?.color ?? '#ffffff'));
        }
      }
    }
    return { type: 'FeatureCollection', features };
  }

  // Work geometry (rays / arcs / wedge / locus) as one GeoJSON source.
  createEffect(() => {
    const m = map();
    if (!m || !isReady()) return;

    const data = buildWorkGeoJSON();
    const existing = m.getSource(SOURCE_ID) as maplibregl.GeoJSONSource | undefined;
    if (existing) {
      existing.setData(data);
      return;
    }

    m.addSource(SOURCE_ID, { type: 'geojson', data });
    // A dark casing under the coloured work lines keeps them legible on light
    // and satellite basemaps (a blue ray over blue ocean would vanish).
    const CASING = 'rgba(0,0,0,0.55)';
    // The compass guess: same green as the GPS marker it starts from, faint
    // and sparsely dashed so it never reads as a solved (red) wedge.
    m.addLayer({
      id: 'pinpoint-compass-wedge-fill',
      type: 'fill',
      source: SOURCE_ID,
      filter: ['==', ['get', 'kind'], 'compass-wedge'],
      paint: { 'fill-color': EXIF_GPS_COLOR, 'fill-opacity': 0.08 },
    });
    m.addLayer({
      id: 'pinpoint-compass-wedge-casing',
      type: 'line',
      source: SOURCE_ID,
      filter: ['==', ['get', 'kind'], 'compass-wedge'],
      paint: { 'line-color': CASING, 'line-width': 3.5, 'line-opacity': 0.4 },
    });
    m.addLayer({
      id: 'pinpoint-compass-wedge-line',
      type: 'line',
      source: SOURCE_ID,
      filter: ['==', ['get', 'kind'], 'compass-wedge'],
      paint: {
        'line-color': EXIF_GPS_COLOR,
        'line-width': 1.6,
        'line-opacity': 0.9,
        'line-dasharray': [1, 2.5],
      },
    });
    m.addLayer({
      id: 'pinpoint-cone-estimate-fill',
      type: 'fill',
      source: SOURCE_ID,
      filter: ['==', ['get', 'kind'], 'cone-estimate'],
      paint: {
        'fill-color': ['coalesce', ['get', 'color'], '#ffffff'],
        'fill-opacity': 0.12,
      },
    });
    m.addLayer({
      id: 'pinpoint-cone-estimate-line',
      type: 'line',
      source: SOURCE_ID,
      filter: ['==', ['get', 'kind'], 'cone-estimate'],
      paint: {
        'line-color': ['coalesce', ['get', 'color'], '#ffffff'],
        'line-width': 1.5,
        'line-opacity': 0.8,
        'line-dasharray': [1, 2.5],
      },
    });
    m.addLayer({
      id: 'pinpoint-cone-fill',
      type: 'fill',
      source: SOURCE_ID,
      filter: ['==', ['get', 'kind'], 'cone'],
      paint: {
        'fill-color': ['coalesce', ['get', 'color'], '#ffffff'],
        'fill-opacity': 0.2,
      },
    });
    m.addLayer({
      id: 'pinpoint-cone-line',
      type: 'line',
      source: SOURCE_ID,
      filter: ['==', ['get', 'kind'], 'cone'],
      paint: {
        'line-color': ['coalesce', ['get', 'color'], '#ffffff'],
        'line-width': 1.8,
        'line-opacity': 0.9,
        'line-dasharray': [2, 2],
      },
    });
    m.addLayer({
      id: 'pinpoint-wedge-fill',
      type: 'fill',
      source: SOURCE_ID,
      filter: ['==', ['get', 'kind'], 'wedge'],
      paint: { 'fill-color': CAMERA_COLOR, 'fill-opacity': 0.18 },
    });
    m.addLayer({
      id: 'pinpoint-wedge-casing',
      type: 'line',
      source: SOURCE_ID,
      filter: ['==', ['get', 'kind'], 'wedge'],
      paint: { 'line-color': CASING, 'line-width': 4, 'line-opacity': 0.5 },
    });
    m.addLayer({
      id: 'pinpoint-wedge-line',
      type: 'line',
      source: SOURCE_ID,
      filter: ['==', ['get', 'kind'], 'wedge'],
      paint: {
        'line-color': CAMERA_COLOR,
        'line-width': 2,
        'line-opacity': 0.95,
        'line-dasharray': [2, 2],
      },
    });
    m.addLayer({
      id: 'pinpoint-arcs',
      type: 'line',
      source: SOURCE_ID,
      filter: ['==', ['get', 'kind'], 'arc'],
      paint: {
        'line-color': '#e2e8f0',
        'line-width': 1.6,
        'line-opacity': 0.85,
        'line-dasharray': [3, 3],
      },
    });
    m.addLayer({
      id: 'pinpoint-locus',
      type: 'line',
      source: SOURCE_ID,
      filter: ['==', ['get', 'kind'], 'locus'],
      paint: {
        'line-color': CAMERA_COLOR,
        'line-width': 3,
        'line-opacity': 1,
        'line-dasharray': [2, 1.5],
      },
    });
    m.addLayer({
      id: 'pinpoint-ray-casing',
      type: 'line',
      source: SOURCE_ID,
      filter: ['==', ['get', 'kind'], 'ray'],
      paint: { 'line-color': CASING, 'line-width': 4.5, 'line-opacity': 0.5 },
      layout: { 'line-cap': 'round' },
    });
    m.addLayer({
      id: 'pinpoint-rays',
      type: 'line',
      source: SOURCE_ID,
      filter: ['==', ['get', 'kind'], 'ray'],
      paint: {
        'line-color': ['coalesce', ['get', 'color'], '#ffffff'],
        'line-width': 2.5,
        'line-opacity': 1,
      },
      layout: { 'line-cap': 'round' },
    });
  });

  // Landmark markers — DOM markers survive style swaps and are draggable.
  createEffect(() => {
    const m = map();
    if (!m) return;

    const seen = new Set<string>();
    props.landmarks.forEach((lm, index) => {
      if (!lm.coord) return;
      seen.add(lm.id);
      let marker = markers.get(lm.id);
      if (!marker) {
        const el = document.createElement('div');
        el.className = 'w-[22px] h-[22px] rounded-full grid place-items-center text-[11px] font-bold text-white border-2 shadow-lg cursor-grab';
        el.addEventListener('click', (e) => {
          e.stopPropagation();
          props.onSelect(lm.id);
        });
        marker = new maplibregl.Marker({ element: el, draggable: true }).setLngLat([lm.coord.lng, lm.coord.lat]).addTo(m);
        marker.on('dragend', () => {
          const pos = marker!.getLngLat();
          props.onMoveLandmark(lm.id, { lat: pos.lat, lng: pos.lng });
        });
        markers.set(lm.id, marker);
      }
      const el = marker.getElement();
      el.style.backgroundColor = lm.color;
      el.style.borderColor = props.selectedId === lm.id ? '#ffffff' : 'rgba(255,255,255,0.7)';
      el.textContent = String(index + 1);
      el.title = lm.name || `Landmark ${index + 1}`;
      const current = marker.getLngLat();
      if (Math.abs(current.lat - lm.coord.lat) > 1e-9 || Math.abs(current.lng - lm.coord.lng) > 1e-9) {
        marker.setLngLat([lm.coord.lng, lm.coord.lat]);
      }
    });

    for (const [id, marker] of markers) {
      if (!seen.has(id)) {
        marker.remove();
        markers.delete(id);
      }
    }
  });

  // Camera marker for the solved position.
  createEffect(() => {
    const m = map();
    if (!m) return;
    const sol = props.solution;
    if (sol?.status === 'solved') {
      if (!cameraMarker) {
        const el = document.createElement('div');
        el.className = 'w-[30px] h-[30px] rounded-full grid place-items-center border-2 border-white shadow-xl';
        el.style.backgroundColor = CAMERA_COLOR;
        el.innerHTML = CAMERA_SVG;
        el.title = 'Estimated camera position';
        cameraMarker = new maplibregl.Marker({ element: el }).setLngLat([sol.camera.lng, sol.camera.lat]).addTo(m);
      }
      cameraMarker.setLngLat([sol.camera.lng, sol.camera.lat]);
    } else if (cameraMarker) {
      cameraMarker.remove();
      cameraMarker = null;
    }
  });

  // Marker for the photo's own EXIF GPS tag, when present.
  createEffect(() => {
    const m = map();
    if (!m) return;
    const gps = props.exifGps;
    if (gps) {
      if (!gpsMarker) {
        const el = document.createElement('div');
        el.className = 'w-[24px] h-[24px] rounded-full grid place-items-center border-2 border-white/80 shadow-lg';
        el.style.backgroundColor = EXIF_GPS_COLOR;
        el.innerHTML = CAMERA_SVG;
        el.title = "The photo's own EXIF GPS tag";
        gpsMarker = new maplibregl.Marker({ element: el }).setLngLat([gps.lng, gps.lat]).addTo(m);
      }
      gpsMarker.setLngLat([gps.lng, gps.lat]);
    } else if (gpsMarker) {
      gpsMarker.remove();
      gpsMarker = null;
    }
  });

  onCleanup(() => {
    const m = map();
    for (const marker of markers.values()) marker.remove();
    markers.clear();
    cameraMarker?.remove();
    gpsMarker?.remove();
    if (!m) return;
    for (const layerId of [
      'pinpoint-rays',
      'pinpoint-ray-casing',
      'pinpoint-locus',
      'pinpoint-arcs',
      'pinpoint-wedge-line',
      'pinpoint-wedge-casing',
      'pinpoint-wedge-fill',
      'pinpoint-cone-line',
      'pinpoint-cone-fill',
      'pinpoint-cone-estimate-line',
      'pinpoint-cone-estimate-fill',
      'pinpoint-compass-wedge-line',
      'pinpoint-compass-wedge-casing',
      'pinpoint-compass-wedge-fill',
    ]) {
      if (m.getLayer(layerId)) m.removeLayer(layerId);
    }
    if (m.getSource(SOURCE_ID)) m.removeSource(SOURCE_ID);
  });

  return null;
}
