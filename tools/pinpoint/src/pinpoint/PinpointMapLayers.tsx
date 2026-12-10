/**
 * Map-side visuals for Pinpoint: draggable landmark markers, the solved
 * camera marker, and the "show the work" geometry (sight-line rays, the
 * inscribed-angle construction arcs, the FOV wedge, the 2-landmark locus).
 */

import { createEffect, onSettled } from 'solid-js';
import * as maplibregl from 'maplibre-gl';
import { createLayerPlace, useMapContext } from '@tpg-kit/map';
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
  // Where this component is written among the map's layers: its own go there, lowest first.
  const place = createLayerPlace();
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

  // Each thing on the map is one effect in two halves, as @tpg-kit/map's layers are written: compute
  // reads the map and the props (the landmarks are a store: what apply needs of them is read here),
  // apply makes the thing when it isn't there and updates it when it is. The teardown is below.

  // Work geometry (rays / arcs / wedge / locus) as one GeoJSON source.
  createEffect(
    () => {
      const m = map();
      return m && isReady() ? { m, data: buildWorkGeoJSON() } : null;
    },
    (next) => {
      if (!next) return;
      const { m, data } = next;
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
      place.add(m, {
        id: 'pinpoint-compass-wedge-fill',
        type: 'fill',
        source: SOURCE_ID,
        filter: ['==', ['get', 'kind'], 'compass-wedge'],
        paint: { 'fill-color': EXIF_GPS_COLOR, 'fill-opacity': 0.08 },
      });
      place.add(m, {
        id: 'pinpoint-compass-wedge-casing',
        type: 'line',
        source: SOURCE_ID,
        filter: ['==', ['get', 'kind'], 'compass-wedge'],
        paint: { 'line-color': CASING, 'line-width': 3.5, 'line-opacity': 0.4 },
      });
      place.add(m, {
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
      place.add(m, {
        id: 'pinpoint-cone-estimate-fill',
        type: 'fill',
        source: SOURCE_ID,
        filter: ['==', ['get', 'kind'], 'cone-estimate'],
        paint: {
          'fill-color': ['coalesce', ['get', 'color'], '#ffffff'],
          'fill-opacity': 0.12,
        },
      });
      place.add(m, {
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
      place.add(m, {
        id: 'pinpoint-cone-fill',
        type: 'fill',
        source: SOURCE_ID,
        filter: ['==', ['get', 'kind'], 'cone'],
        paint: {
          'fill-color': ['coalesce', ['get', 'color'], '#ffffff'],
          'fill-opacity': 0.2,
        },
      });
      place.add(m, {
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
      place.add(m, {
        id: 'pinpoint-wedge-fill',
        type: 'fill',
        source: SOURCE_ID,
        filter: ['==', ['get', 'kind'], 'wedge'],
        paint: { 'fill-color': CAMERA_COLOR, 'fill-opacity': 0.18 },
      });
      place.add(m, {
        id: 'pinpoint-wedge-casing',
        type: 'line',
        source: SOURCE_ID,
        filter: ['==', ['get', 'kind'], 'wedge'],
        paint: { 'line-color': CASING, 'line-width': 4, 'line-opacity': 0.5 },
      });
      place.add(m, {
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
      place.add(m, {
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
      place.add(m, {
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
      place.add(m, {
        id: 'pinpoint-ray-casing',
        type: 'line',
        source: SOURCE_ID,
        filter: ['==', ['get', 'kind'], 'ray'],
        paint: { 'line-color': CASING, 'line-width': 4.5, 'line-opacity': 0.5 },
        layout: { 'line-cap': 'round' },
      });
      place.add(m, {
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
    },
  );

  // The camera's marker and the landmarks' — DOM markers survive style swaps, and a landmark's is
  // draggable. One effect for both: HTML markers stack in the order they're made, and when a
  // landmark's map position completes a solve the camera's marker is made first, under that
  // landmark's, as it always has been. Two effects would make them in Solid's order, not this one.
  let cameraOf: PinpointSolution | null = null;
  createEffect(
    () => {
      const m = map();
      if (!m) return null;
      const sol = props.solution;
      const selectedId = props.selectedId;
      return {
        m,
        // The solve the camera stands for: the marker moves when the solve is another one.
        solved: sol?.status === 'solved' ? sol : null,
        // Every landmark with a map position: its number is its place among all of them.
        pins: props.landmarks.flatMap((lm, index) =>
          lm.coord ? [{ id: lm.id, index, lat: lm.coord.lat, lng: lm.coord.lng, color: lm.color, name: lm.name, selected: selectedId === lm.id }] : [],
        ),
      };
    },
    (next) => {
      if (!next) return;
      const { m, solved, pins } = next;

      // Camera marker for the solved position.
      if (solved) {
        if (solved !== cameraOf) {
          if (!cameraMarker) {
            const el = document.createElement('div');
            el.className = 'w-[30px] h-[30px] rounded-full grid place-items-center border-2 border-white shadow-xl';
            el.style.backgroundColor = CAMERA_COLOR;
            el.innerHTML = CAMERA_SVG;
            el.title = 'Estimated camera position';
            cameraMarker = new maplibregl.Marker({ element: el }).setLngLat([solved.camera.lng, solved.camera.lat]).addTo(m);
          }
          cameraMarker.setLngLat([solved.camera.lng, solved.camera.lat]);
        }
      } else if (cameraMarker) {
        cameraMarker.remove();
        cameraMarker = null;
      }
      cameraOf = solved;

      // Landmark markers.
      const seen = new Set<string>();
      for (const pin of pins) {
        seen.add(pin.id);
        let marker = markers.get(pin.id);
        if (!marker) {
          const el = document.createElement('div');
          el.className = 'w-[22px] h-[22px] rounded-full grid place-items-center text-[11px] font-bold text-white border-2 shadow-lg cursor-grab';
          el.addEventListener('click', (e) => {
            e.stopPropagation();
            props.onSelect(pin.id);
          });
          const made = new maplibregl.Marker({ element: el, draggable: true }).setLngLat([pin.lng, pin.lat]).addTo(m);
          made.on('dragend', () => {
            const pos = made.getLngLat();
            props.onMoveLandmark(pin.id, { lat: pos.lat, lng: pos.lng });
          });
          markers.set(pin.id, made);
          marker = made;
        }
        const el = marker.getElement();
        el.style.backgroundColor = pin.color;
        el.style.borderColor = pin.selected ? '#ffffff' : 'rgba(255,255,255,0.7)';
        el.textContent = String(pin.index + 1);
        el.title = pin.name || `Landmark ${pin.index + 1}`;
        const current = marker.getLngLat();
        if (Math.abs(current.lat - pin.lat) > 1e-9 || Math.abs(current.lng - pin.lng) > 1e-9) {
          marker.setLngLat([pin.lng, pin.lat]);
        }
      }

      for (const [id, marker] of markers) {
        if (!seen.has(id)) {
          marker.remove();
          markers.delete(id);
        }
      }
    },
  );

  // Marker for the photo's own EXIF GPS tag, when present.
  createEffect(
    () => {
      const m = map();
      const gps = props.exifGps;
      return m ? { m, gps: gps ? { lat: gps.lat, lng: gps.lng } : null } : null;
    },
    (next) => {
      if (!next) return;
      const { m, gps } = next;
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
    },
  );

  onSettled(() => () => {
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

  return place.mark;
}
