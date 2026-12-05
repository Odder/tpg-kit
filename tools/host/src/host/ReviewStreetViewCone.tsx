/**
 * Street View orientation overlay for the review map: a camera "pegman" marker
 * at the focused coordinate plus a translucent view cone showing which way the
 * embedded Street View panorama is aimed. Grab the cone and swing it to re-aim;
 * the panorama pane follows on release.
 *
 * The keyless svembed iframe is cross-origin and opaque, so the map is the
 * single source of truth for heading — we can *command* the panorama's heading
 * (via the cbp URL param) but never read back the viewer's own free panning.
 * The apex sits at the requested coordinate; the real panorama snaps to the
 * nearest capture nearby, so treat the marker as approximate.
 */

import { createEffect, onCleanup } from 'solid-js';
import * as maplibregl from 'maplibre-gl';
import { useMapContext } from '@tpg-kit/map';
import { getBearing, getDestination } from '@tpg-kit/geo';
import type { Coordinate } from '@tpg-kit/geo';

interface StreetViewConeProps {
  /** Camera position — the panorama's requested (pre-snap) coordinate. */
  coord: Coordinate;
  /** Committed heading, degrees clockwise from north. */
  heading: number;
  /** Horizontal field of view, degrees. */
  fov: number;
  /** Show the drag-to-aim handle. Off when the panorama itself drives the
   *  heading (interactive/keyed mode) — the handle would just be redundant. */
  rotatable?: boolean;
  /** Live update while the cone is being swung. */
  onRotate?: (headingDeg: number) => void;
  /** Fired on release — commit the heading (reloads the panorama pane). */
  onCommit?: (headingDeg: number) => void;
}

const SOURCE_ID = 'sv-cone-source';
const FILL_ID = 'sv-cone-fill';
const LINE_ID = 'sv-cone-line';
const CONE_COLOR = '#fbbf24';
/** Desired on-screen cone length, px — kept constant across zoom levels. */
const TARGET_PX = 130;

const EYE_SVG = `
<svg width="10" height="10" fill="none" stroke="#1a1205" stroke-width="2.4" viewBox="0 0 24 24">
  <path stroke-linecap="round" stroke-linejoin="round" d="M15 12a3 3 0 11-6 0 3 3 0 016 0z"/>
  <path stroke-linecap="round" stroke-linejoin="round" d="M2.458 12C3.732 7.943 7.523 5 12 5c4.478 0 8.268 2.943 9.542 7-1.274 4.057-5.064 7-9.542 7-4.477 0-8.268-2.943-9.542-7z"/>
</svg>`;

const HANDLE_SVG = `
<svg width="12" height="12" fill="none" stroke="#1a1205" stroke-width="2.2" viewBox="0 0 24 24">
  <path stroke-linecap="round" stroke-linejoin="round" d="M4 9a8 8 0 0113.5-3.5L20 8M20 4v4h-4"/>
  <path stroke-linecap="round" stroke-linejoin="round" d="M20 15a8 8 0 01-13.5 3.5L4 16M4 20v-4h4"/>
</svg>`;

const EMPTY: GeoJSON.FeatureCollection = { type: 'FeatureCollection', features: [] };

export function StreetViewCone(props: StreetViewConeProps) {
  const { map, isReady } = useMapContext();
  let pegman: maplibregl.Marker | null = null;
  let handle: maplibregl.Marker | null = null;
  let onView: (() => void) | null = null;
  let dragging = false;
  let currentHeading = props.heading;

  /** Metres for a ~TARGET_PX cone at the current zoom and camera latitude. */
  function coneMetres(): number {
    const m = map();
    if (!m) return 120;
    const mPerPx = (156543.03392 * Math.cos((props.coord.lat * Math.PI) / 180)) / Math.pow(2, m.getZoom());
    return Math.max(20, mPerPx * TARGET_PX);
  }

  /** The cone polygon: apex at the camera, a rounded far edge across the FOV. */
  function wedge(headingDeg: number): Coordinate[] {
    const km = coneMetres() / 1000;
    const half = props.fov / 2;
    const steps = 14;
    const pts: Coordinate[] = [props.coord];
    for (let i = 0; i <= steps; i++) {
      pts.push(getDestination(props.coord, km, headingDeg - half + (props.fov * i) / steps));
    }
    pts.push(props.coord);
    return pts;
  }

  function redraw(headingDeg: number) {
    const m = map();
    if (!m || !isReady()) return;
    const src = m.getSource(SOURCE_ID) as maplibregl.GeoJSONSource | undefined;
    if (src) {
      src.setData({
        type: 'FeatureCollection',
        features: [
          {
            type: 'Feature',
            geometry: {
              type: 'Polygon',
              coordinates: [wedge(headingDeg).map((p) => [p.lng, p.lat])],
            },
            properties: {},
          },
        ],
      });
    }
    if (pegman) pegman.setLngLat([props.coord.lng, props.coord.lat]);
    if (handle) {
      const tip = getDestination(props.coord, coneMetres() / 1000, headingDeg);
      handle.setLngLat([tip.lng, tip.lat]);
    }
  }

  /** Swing the cone by dragging the tip handle; commit (reload pane) on release. */
  function beginRotate(e: PointerEvent) {
    if (e.button !== 0) return;
    const m = map();
    if (!m) return;
    e.preventDefault();
    e.stopPropagation();
    dragging = true;
    m.dragPan.disable();
    const rect = m.getCanvas().getBoundingClientRect();
    const onMove = (ev: PointerEvent) => {
      const ll = m.unproject([ev.clientX - rect.left, ev.clientY - rect.top]);
      const h = (getBearing(props.coord, { lat: ll.lat, lng: ll.lng }) + 360) % 360;
      currentHeading = h;
      redraw(h);
      props.onRotate?.(h);
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      dragging = false;
      m.dragPan.enable();
      props.onCommit?.(currentHeading);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  }

  createEffect(() => {
    const m = map();
    const ready = isReady();
    const coord = props.coord; // track position
    const heading = props.heading; // track committed heading
    if (!m || !ready) return;

    if (!m.getSource(SOURCE_ID)) {
      m.addSource(SOURCE_ID, { type: 'geojson', data: EMPTY });
      m.addLayer({
        id: FILL_ID,
        type: 'fill',
        source: SOURCE_ID,
        paint: { 'fill-color': CONE_COLOR, 'fill-opacity': 0.16 },
      });
      m.addLayer({
        id: LINE_ID,
        type: 'line',
        source: SOURCE_ID,
        paint: {
          'line-color': CONE_COLOR,
          'line-width': 1.5,
          'line-opacity': 0.9,
          'line-dasharray': [2, 2],
        },
      });
    }

    if (!pegman) {
      // Deliberately smaller than the submission marker — the camera snaps to
      // the nearest coverage (often a few metres off the guess), so it's a
      // secondary reference, not the point being scored.
      const el = document.createElement('div');
      el.className = 'w-[16px] h-[16px] rounded-full grid place-items-center border-2 border-white shadow-lg';
      el.style.backgroundColor = CONE_COLOR;
      el.style.pointerEvents = 'none'; // purely a visual; only the handle grabs
      el.innerHTML = EYE_SVG;
      el.title = 'Street View camera (approximate) — the panorama pane looks along the cone';
      pegman = new maplibregl.Marker({ element: el }).setLngLat([coord.lng, coord.lat]).addTo(m);
    }

    if (!handle && props.rotatable !== false) {
      const el = document.createElement('div');
      el.className =
        'w-[22px] h-[22px] rounded-full grid place-items-center border-2 border-white shadow-lg cursor-grab hover:scale-110 transition-transform touch-none';
      el.style.backgroundColor = CONE_COLOR;
      el.innerHTML = HANDLE_SVG;
      el.title = 'Drag to aim Street View';
      el.addEventListener('pointerdown', beginRotate);
      handle = new maplibregl.Marker({ element: el }).setLngLat([coord.lng, coord.lat]).addTo(m);
    }

    // Keep the cone a constant on-screen size: redraw on zoom/pan. Bound once
    // and torn down in the component cleanup (not here — an effect's onCleanup
    // fires on every re-run, which would strand the listeners after the first
    // prop change).
    if (!onView) {
      onView = () => redraw(currentHeading);
      m.on('zoom', onView);
      m.on('move', onView);
    }

    if (!dragging) {
      currentHeading = heading;
      redraw(heading);
    }
  });

  onCleanup(() => {
    const m = map();
    pegman?.remove();
    handle?.remove();
    pegman = null;
    handle = null;
    if (!m) return;
    if (onView) {
      m.off('zoom', onView);
      m.off('move', onView);
      onView = null;
    }
    if (m.getLayer(LINE_ID)) m.removeLayer(LINE_ID);
    if (m.getLayer(FILL_ID)) m.removeLayer(FILL_ID);
    if (m.getSource(SOURCE_ID)) m.removeSource(SOURCE_ID);
  });

  return null;
}
