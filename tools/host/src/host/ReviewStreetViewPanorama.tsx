/**
 * Interactive Google Street View pane for the review flow — the upgrade from
 * the keyless svembed iframe. Because this is the real Maps JS panorama we can
 * read its heading (`pov_changed`) and snapped location (`position_changed`)
 * back out, so the map cone tracks where the viewer is *actually* looking.
 *
 * Two-way: dragging the cone on the map turns the panorama (props.heading →
 * setPov); panning/walking the panorama swings the cone and moves its apex
 * (onPovChange / onPositionChange). Echo suppression on both channels stops the
 * apply↔report round-trip from looping.
 *
 * Rendered only when VITE_GOOGLE_MAPS_KEY is set; otherwise the modal keeps the
 * keyless embed. Types are loose (`any`) to avoid pulling in @types/google.maps.
 */

import { createEffect, onCleanup, onMount } from 'solid-js';
import { loadGoogleMaps } from '@tpg-kit/browser';
import { getDistance } from '@tpg-kit/geo';
import type { Coordinate } from '@tpg-kit/geo';

export type StreetViewStatus = 'ok' | 'none' | 'error';

interface Props {
  /** Requested camera position (the submission's coordinate). */
  coord: Coordinate;
  /** Heading to apply, degrees clockwise from north. */
  heading: number;
  /** User panned the panorama → its new heading. */
  onPovChange: (headingDeg: number) => void;
  /** Panorama snapped or walked to a new spot → its true position. */
  onPositionChange: (coord: Coordinate) => void;
  /** Coverage found, none nearby, or the API failed to load. */
  onStatus: (status: StreetViewStatus) => void;
}

/** How far to hunt for a panorama around the requested point, metres. */
const SEARCH_RADIUS_M = 60;

/** Smallest signed difference between two bearings, degrees (−180..180]. */
function angleDelta(a: number, b: number): number {
  return ((((a - b) % 360) + 540) % 360) - 180;
}

export function ReviewStreetViewPanorama(props: Props) {
  let container!: HTMLDivElement;
  let panorama: any = null;
  let service: any = null;
  let disposed = false;
  // Echo suppression: the last heading/position WE pushed to the panorama, so
  // the change events it fires back in response don't bounce out again.
  let lastAppliedHeading = props.heading;
  let lastResolvedPos: Coordinate | null = null;

  /** Point the panorama at `target`, snapping to the nearest coverage. */
  function resolve(target: Coordinate) {
    if (!service || !panorama || disposed) return;
    service.getPanorama({ location: { lat: target.lat, lng: target.lng }, radius: SEARCH_RADIUS_M }, (data: any, status: any) => {
      if (disposed) return;
      if (status === 'OK' && data?.location?.pano) {
        lastAppliedHeading = props.heading;
        panorama.setPano(data.location.pano);
        panorama.setPov({ heading: props.heading, pitch: 0 });
        props.onStatus('ok');
        // position_changed fires next and reports the snapped location.
      } else {
        props.onStatus('none');
      }
    });
  }

  onMount(async () => {
    let maps: any;
    try {
      maps = await loadGoogleMaps();
    } catch {
      if (!disposed) props.onStatus('error');
      return;
    }
    if (disposed) return;

    service = new maps.StreetViewService();
    panorama = new maps.StreetViewPanorama(container, {
      visible: true,
      motionTracking: false,
      motionTrackingControl: false,
      addressControl: false,
      fullscreenControl: false,
      showRoadLabels: true,
      pov: { heading: props.heading, pitch: 0 },
    });

    panorama.addListener('pov_changed', () => {
      const h = (panorama.getPov().heading + 360) % 360;
      // Our own setPov echoes back — absorb it, don't re-report.
      if (Math.abs(angleDelta(h, lastAppliedHeading)) < 0.5) {
        lastAppliedHeading = h;
        return;
      }
      lastAppliedHeading = h;
      props.onPovChange(h);
    });

    panorama.addListener('position_changed', () => {
      const p = panorama.getPosition();
      if (!p) return;
      const coord = { lat: p.lat(), lng: p.lng() };
      lastResolvedPos = coord;
      props.onPositionChange(coord);
    });

    resolve(props.coord);
  });

  // Reposition when the requested coord changes (new submission / moved point).
  // Skip the echo where props.coord is just the snapped position we reported.
  createEffect(() => {
    const c = props.coord;
    if (!panorama) return;
    if (lastResolvedPos && getDistance(c, lastResolvedPos) < 0.002) return; // ~2 m
    resolve(c);
  });

  // Apply heading when the cone (or the default aim) changes it.
  createEffect(() => {
    const h = props.heading;
    if (!panorama) return;
    if (Math.abs(angleDelta(h, lastAppliedHeading)) < 0.5) return;
    lastAppliedHeading = h;
    panorama.setPov({ heading: h, pitch: panorama.getPov()?.pitch ?? 0 });
  });

  onCleanup(() => {
    disposed = true;
    const maps = (window as any).google?.maps;
    if (panorama && maps?.event) maps.event.clearInstanceListeners(panorama);
    panorama = null;
    service = null;
  });

  return <div ref={container} class="absolute inset-0" />;
}
