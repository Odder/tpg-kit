// A circle on the map as a ring of short great-circle chords: MapTools' scratch circles,
// and the Closest and Host maps' circle targets, which build theirs the same way. The map layer
// gives each chord its colour and opacity.

import { destination as turfDestination, point as turfPoint } from '@turf/turf';
import type { Coordinate } from './types';

/** One chord of a ring. */
export interface RingChord {
  start: Coordinate;
  end: Coordinate;
}

// Match the segment density used by the target circles elsewhere so rings stay
// smooth at large radii without over-tessellating small ones.
/** How many chords a ring of `radiusKm` gets: 8 per 50 km, from 64 to 256. */
export function circleSegments(radiusKm: number): number {
  return Math.min(256, Math.max(64, Math.round(radiusKm / 50) * 8));
}

/**
 * The ring `radiusKm` around `center`: `circleSegments(radiusKm)` chords between the points at
 * that distance, starting due south (bearing -180) and going round through the west, north and
 * east, each end computed on its own (the last one at bearing 180, not the first one again).
 * There's no check on the radius: MapTools draws nothing for a radius of 0 or less, and the
 * circle targets draw what this gives.
 */
export function circleRing(center: Coordinate, radiusKm: number): RingChord[] {
  const origin = turfPoint([center.lng, center.lat]);
  const segments = circleSegments(radiusKm);
  const chords: RingChord[] = [];
  for (let i = 0; i < segments; i++) {
    const b1 = (i / segments) * 360 - 180;
    const b2 = ((i + 1) / segments) * 360 - 180;
    const d1 = turfDestination(origin, radiusKm, b1, { units: 'kilometers' });
    const d2 = turfDestination(origin, radiusKm, b2, { units: 'kilometers' });
    chords.push({
      start: { lat: d1.geometry.coordinates[1], lng: d1.geometry.coordinates[0] },
      end: { lat: d2.geometry.coordinates[1], lng: d2.geometry.coordinates[0] },
    });
  }
  return chords;
}
