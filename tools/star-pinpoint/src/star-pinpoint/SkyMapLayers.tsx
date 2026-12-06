/**
 * The fix on the map: the answer, its honest uncertainty (the 95 % ellipse,
 * or for stars-only fixes the traced likelihood region), and the celestial
 * navigator's working — each named star's circle of equal altitude around the
 * spot where it was straight overhead, all crossing at the answer. When the
 * photo's time zone is unknown, the other zones' answers sit along the same
 * latitude (each hour moves it 15°).
 */

import { createEffect, onSettled } from 'solid-js';
import * as maplibregl from 'maplibre-gl';
import { createLayerPlace, useMapContext } from '@tpg-kit/map';
import type { Coordinate } from '@tpg-kit/base';
import type { LatLng } from '@tpg-kit/sky';
import type { FixLine, FixQuality } from '@tpg-kit/sky';

export interface StarCircle {
  name: string;
  gp: LatLng;
  ring: LatLng[];
}

interface Props {
  answer: LatLng | null;
  /** 95 % outline (ellipse or traced region), closed. */
  outline: LatLng[] | null;
  /** A line answer: its centre and 95 % band. */
  line: FixLine | null;
  /** No time known: the 95 % latitude band, all the way round. */
  band: { south: number; north: number } | null;
  /** 1σ ellipse, closed — drawn faint inside the 95 %. */
  inner: LatLng[] | null;
  quality: FixQuality | null;
  circles: StarCircle[];
  zoneCandidates: Array<{ at: LatLng; label: string }>;
  exifGps: Coordinate | null;
}

const SOURCE = 'starpin-source';
const LAYERS = [
  'starpin-band-fill',
  'starpin-band-edge',
  'starpin-line-casing',
  'starpin-line',
  'starpin-outline-fill',
  'starpin-outline-casing',
  'starpin-outline',
  'starpin-inner',
  'starpin-circles',
];
const ANSWER_COLOR = '#ef4444';
const GPS_COLOR = '#22c55e';
const CIRCLE_COLOR = '#7dd3fc';

const STAR_SVG = `<svg width="15" height="15" viewBox="0 0 24 24" fill="white"><path d="M12 2.5l2.9 6.2 6.6.6-5 4.5 1.5 6.6L12 17l-6 3.4 1.5-6.6-5-4.5 6.6-.6z"/></svg>`;

const ring = (path: LatLng[]) => path.map((p) => [p.lng, p.lat]);

export function SkyMapLayers(props: Props) {
  const { map, isReady } = useMapContext();
  // Where this component is written among the map's layers: its own go there, lowest first.
  const place = createLayerPlace();
  let answerMarker: maplibregl.Marker | null = null;
  let gpsMarker: maplibregl.Marker | null = null;
  const gpMarkers: maplibregl.Marker[] = [];
  const zoneMarkers: maplibregl.Marker[] = [];

  /** Everything the one source holds, built from the props where they're tracked. */
  const drawn = (): GeoJSON.FeatureCollection => {
    const features: GeoJSON.Feature[] = [];
    if (props.outline && props.outline.length > 3) {
      features.push({
        type: 'Feature',
        geometry: { type: 'Polygon', coordinates: [ring(props.outline)] },
        properties: { kind: 'outline', quality: props.quality },
      });
    }
    const b = props.band;
    if (b) {
      const ring = [
        [-180, b.south],
        [0, b.south],
        [180, b.south],
        [180, b.north],
        [0, b.north],
        [-180, b.north],
        [-180, b.south],
      ];
      features.push({ type: 'Feature', geometry: { type: 'Polygon', coordinates: [ring] }, properties: { kind: 'outline', quality: 'weak' } });
    }
    const ln = props.line;
    if (ln && ln.path.length >= 2) {
      // The band as one quad per stretch — a single ring breaks where the line crosses a pole.
      for (let i = 0; i + 1 < ln.path.length; i++) {
        const quad = [ln.left[i], ln.left[i + 1], ln.right[i + 1], ln.right[i], ln.left[i]];
        features.push({ type: 'Feature', geometry: { type: 'Polygon', coordinates: [ring(quad)] }, properties: { kind: 'band' } });
      }
      for (const edge of [ln.left, ln.right])
        features.push({ type: 'Feature', geometry: { type: 'LineString', coordinates: ring(edge) }, properties: { kind: 'band-edge' } });
      features.push({ type: 'Feature', geometry: { type: 'LineString', coordinates: ring(ln.path) }, properties: { kind: 'line' } });
    }
    if (props.inner && props.inner.length > 3) {
      features.push({ type: 'Feature', geometry: { type: 'LineString', coordinates: ring(props.inner) }, properties: { kind: 'inner' } });
    }
    for (const c of props.circles) {
      features.push({ type: 'Feature', geometry: { type: 'LineString', coordinates: ring(c.ring) }, properties: { kind: 'circle' } });
    }
    return { type: 'FeatureCollection', features };
  };

  // Each thing on the map is one effect in two halves, as @tpg-kit/map's layers are written: compute
  // reads the map and the props, apply makes the thing when it isn't there and updates it when it is.
  // The teardown is below.
  createEffect(
    () => {
      const m = map();
      return m && isReady() ? { m, data: drawn() } : null;
    },
    (next) => {
      if (!next) return;
      const { m, data } = next;
      const src = m.getSource(SOURCE) as maplibregl.GeoJSONSource | undefined;
      if (src) {
        src.setData(data);
        return;
      }
      m.addSource(SOURCE, { type: 'geojson', data });
      place.add(m, {
        id: 'starpin-circles',
        type: 'line',
        source: SOURCE,
        filter: ['==', ['get', 'kind'], 'circle'],
        paint: { 'line-color': CIRCLE_COLOR, 'line-width': 1.3, 'line-opacity': 0.55, 'line-dasharray': [3, 3] },
      });
      place.add(m, {
        id: 'starpin-band-fill',
        type: 'fill',
        source: SOURCE,
        filter: ['==', ['get', 'kind'], 'band'],
        paint: { 'fill-color': ANSWER_COLOR, 'fill-opacity': 0.12, 'fill-antialias': false },
      }); // no seams where the segments meet
      place.add(m, {
        id: 'starpin-band-edge',
        type: 'line',
        source: SOURCE,
        filter: ['==', ['get', 'kind'], 'band-edge'],
        paint: { 'line-color': ANSWER_COLOR, 'line-width': 1, 'line-opacity': 0.5, 'line-dasharray': [2, 2] },
      });
      place.add(m, {
        id: 'starpin-line-casing',
        type: 'line',
        source: SOURCE,
        filter: ['==', ['get', 'kind'], 'line'],
        paint: { 'line-color': 'rgba(0,0,0,0.55)', 'line-width': 4.5, 'line-opacity': 0.5 },
      });
      place.add(m, {
        id: 'starpin-line',
        type: 'line',
        source: SOURCE,
        filter: ['==', ['get', 'kind'], 'line'],
        paint: { 'line-color': ANSWER_COLOR, 'line-width': 2.2, 'line-opacity': 0.95 },
      });
      place.add(m, {
        id: 'starpin-outline-fill',
        type: 'fill',
        source: SOURCE,
        filter: ['==', ['get', 'kind'], 'outline'],
        paint: { 'fill-color': ANSWER_COLOR, 'fill-opacity': ['match', ['get', 'quality'], 'fix', 0.16, 0.08] },
      });
      place.add(m, {
        id: 'starpin-outline-casing',
        type: 'line',
        source: SOURCE,
        filter: ['==', ['get', 'kind'], 'outline'],
        paint: { 'line-color': 'rgba(0,0,0,0.55)', 'line-width': 4, 'line-opacity': 0.5 },
      });
      place.add(m, {
        id: 'starpin-outline',
        type: 'line',
        source: SOURCE,
        filter: ['==', ['get', 'kind'], 'outline'],
        paint: { 'line-color': ANSWER_COLOR, 'line-width': 2, 'line-opacity': 0.95 },
      });
      place.add(m, {
        id: 'starpin-inner',
        type: 'line',
        source: SOURCE,
        filter: ['==', ['get', 'kind'], 'inner'],
        paint: { 'line-color': ANSWER_COLOR, 'line-width': 1.2, 'line-opacity': 0.6, 'line-dasharray': [2, 2] },
      });
    },
  );

  createEffect(
    () => {
      const m = map();
      const a = props.answer;
      return m ? { m, at: a && (props.quality === 'fix' || props.quality === 'weak') ? { lat: a.lat, lng: a.lng } : null } : null;
    },
    (next) => {
      if (!next) return;
      const { m, at } = next;
      if (at) {
        if (!answerMarker) {
          const el = document.createElement('div');
          el.className = 'w-[28px] h-[28px] rounded-full grid place-items-center border-2 border-white shadow-xl';
          el.style.backgroundColor = ANSWER_COLOR;
          el.innerHTML = STAR_SVG;
          el.title = 'Where the stars say the photo was taken';
          answerMarker = new maplibregl.Marker({ element: el }).setLngLat([at.lng, at.lat]).addTo(m);
        }
        answerMarker.setLngLat([at.lng, at.lat]);
      } else if (answerMarker) {
        answerMarker.remove();
        answerMarker = null;
      }
    },
  );

  createEffect(
    () => {
      const m = map();
      return m ? { m, overhead: props.circles.map((c) => ({ name: c.name, lat: c.gp.lat, lng: c.gp.lng })) } : null;
    },
    (next) => {
      if (!next) return;
      for (const mk of gpMarkers.splice(0)) mk.remove();
      for (const c of next.overhead) {
        const el = document.createElement('div');
        el.className =
          'px-1.5 py-0.5 rounded bg-black/70 border border-sky-300/40 text-[10px] font-semibold text-sky-200 whitespace-nowrap pointer-events-none';
        el.textContent = `${c.name} overhead`;
        gpMarkers.push(new maplibregl.Marker({ element: el }).setLngLat([c.lng, c.lat]).addTo(next.m));
      }
    },
  );

  createEffect(
    () => {
      const m = map();
      return m ? { m, zones: props.zoneCandidates.map((z) => ({ label: z.label, lat: z.at.lat, lng: z.at.lng })) } : null;
    },
    (next) => {
      if (!next) return;
      for (const mk of zoneMarkers.splice(0)) mk.remove();
      for (const z of next.zones) {
        const el = document.createElement('div');
        el.className = 'px-1.5 py-0.5 rounded-full bg-accent-orange/90 text-[10px] font-semibold text-white whitespace-nowrap shadow';
        el.textContent = z.label;
        el.title = `Where you'd be if the photo's clock was on ${z.label}`;
        zoneMarkers.push(new maplibregl.Marker({ element: el }).setLngLat([z.lng, z.lat]).addTo(next.m));
      }
    },
  );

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
          el.className = 'w-[20px] h-[20px] rounded-full border-2 border-white/80 shadow-lg';
          el.style.backgroundColor = GPS_COLOR;
          el.title = "The photo's own GPS tag — for reference only, not used in the fix";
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
    answerMarker?.remove();
    gpsMarker?.remove();
    for (const mk of [...gpMarkers, ...zoneMarkers]) mk.remove();
    const m = map();
    if (!m) return;
    for (const id of LAYERS) if (m.getLayer(id)) m.removeLayer(id);
    if (m.getSource(SOURCE)) m.removeSource(SOURCE);
  });

  return place.mark;
}
