/**
 * Utilities for fixing polygon geometries that cross the antimeridian or poles.
 *
 * This module handles two main edge cases in spherical geometry:
 * 1. Antimeridian crossing: When a polygon crosses the ±180° longitude line
 * 2. Polar regions: When a polygon extends over or encircles a pole
 */

import type { Polygon, MultiPolygon, Position } from 'geojson';

/**
 * Check if a ring crosses the antimeridian (has longitude jumps > 180°)
 *
 * Note: This excludes rings that span the full 360° of longitude continuously
 * (like polar caps), which technically have a large jump at the closing edge
 * but don't need splitting.
 */
export function crossesAntimeridian(ring: Position[]): boolean {
  let crossingCount = 0;

  for (let i = 1; i < ring.length; i++) {
    const lng1 = ring[i - 1][0];
    const lng2 = ring[i][0];
    if (Math.abs(lng2 - lng1) > 180) {
      crossingCount++;
    }
  }

  // A true crossing has an odd number of crossings (enter one side, exit the other)
  // A polar cap or complete ring has an even number (or just 1 at the closing edge)
  // If there's only 1 crossing and it's between the last and first point of a closed ring,
  // it's likely a polar cap, not a true crossing
  if (crossingCount === 1 && ring.length >= 3) {
    // Check if the crossing is just the closing edge
    const firstLng = ring[0][0];
    const lastLng = ring[ring.length - 1][0];
    const secondLastLng = ring[ring.length - 2][0];

    // If closing edge (last to first is same point or near-same), check second-last to last
    if (Math.abs(firstLng - lastLng) < 1) {
      // Closed ring - check if second-last to last crosses
      if (Math.abs(lastLng - secondLastLng) > 180) {
        // This is just the closing of a polar cap, not a real crossing
        return false;
      }
    }
  }

  return crossingCount > 0;
}

/**
 * Split a ring at the antimeridian into two rings
 */
export function splitRingAtAntimeridian(ring: Position[]): Position[][] {
  const westRing: Position[] = [];
  const eastRing: Position[] = [];

  for (let i = 0; i < ring.length; i++) {
    const current = ring[i];
    const prev = ring[(i - 1 + ring.length) % ring.length];

    const currentLng = current[0];
    const prevLng = prev[0];

    // Check if we're crossing the antimeridian
    if (i > 0 && Math.abs(currentLng - prevLng) > 180) {
      // Calculate intersection point with antimeridian
      const prevLat = prev[1];
      const currentLat = current[1];

      // Normalize longitudes for interpolation
      let normPrevLng = prevLng;
      let normCurrentLng = currentLng;

      if (prevLng > 0 && currentLng < 0) {
        // Crossing from east to west
        normCurrentLng = currentLng + 360;
      } else {
        // Crossing from west to east
        normPrevLng = prevLng + 360;
      }

      // Interpolate latitude at antimeridian (180 or -180)
      const denominator = Math.abs(normCurrentLng - normPrevLng);
      // Guard against division by zero (happens when crossing at exactly ±180°)
      const t = denominator > 0.0001 ? (180 - Math.abs(prevLng)) / denominator : 0.5;
      const intersectLat = prevLat + t * (currentLat - prevLat);

      if (prevLng > 0) {
        // Was in east, going to west
        eastRing.push([180, intersectLat]);
        westRing.push([-180, intersectLat]);
      } else {
        // Was in west, going to east
        westRing.push([-180, intersectLat]);
        eastRing.push([180, intersectLat]);
      }
    }

    // Add point to appropriate ring
    if (currentLng >= 0) {
      eastRing.push(current);
    } else {
      westRing.push(current);
    }
  }

  // Close rings if needed
  const rings: Position[][] = [];
  if (eastRing.length >= 3) {
    if (eastRing[0][0] !== eastRing[eastRing.length - 1][0] || eastRing[0][1] !== eastRing[eastRing.length - 1][1]) {
      eastRing.push(eastRing[0]);
    }
    rings.push(eastRing);
  }
  if (westRing.length >= 3) {
    if (westRing[0][0] !== westRing[westRing.length - 1][0] || westRing[0][1] !== westRing[westRing.length - 1][1]) {
      westRing.push(westRing[0]);
    }
    rings.push(westRing);
  }

  return rings;
}

/**
 * Check if a ring has vertices near the poles
 */
export function hasPolarVertices(ring: Position[], threshold = 85): 'north' | 'south' | null {
  for (const [, lat] of ring) {
    if (lat > threshold) return 'north';
    if (lat < -threshold) return 'south';
  }
  return null;
}

/**
 * Check if a ring "encircles" a pole - meaning it goes around the pole
 * rather than just touching it. This is detected by checking if the
 * ring spans more than 180° of longitude while at polar latitudes.
 *
 * When a ring encircles a pole, the polygon contains the pole (like "inverse Belgium").
 */
export function encirclesPole(ring: Position[], threshold = 85): 'north' | 'south' | null {
  const pole = hasPolarVertices(ring, threshold);
  if (!pole) return null;

  // Collect all longitudes where the ring is at polar latitudes
  const polarLongitudes: number[] = [];
  for (const [lng, lat] of ring) {
    const isPolar = pole === 'north' ? lat > threshold : lat < -threshold;
    if (isPolar) {
      polarLongitudes.push(lng);
    }
  }

  if (polarLongitudes.length < 2) return null;

  // Check if the polar longitudes span more than 180°
  // This indicates the ring goes "around" the pole
  const minLng = Math.min(...polarLongitudes);
  const maxLng = Math.max(...polarLongitudes);
  const span = maxLng - minLng;

  // If span > 180°, the ring encircles the pole
  if (span > 180) {
    return pole;
  }

  // Check for antimeridian-spanning case
  const hasPositive = polarLongitudes.some((lng) => lng > 90);
  const hasNegative = polarLongitudes.some((lng) => lng < -90);
  if (hasPositive && hasNegative) {
    // Calculate span going the "other way" around
    const positives = polarLongitudes.filter((lng) => lng > 0);
    const negatives = polarLongitudes.filter((lng) => lng < 0);
    const altSpan = 180 - Math.min(...positives) + (180 + Math.max(...negatives));
    if (altSpan < 180 && span > 180 - altSpan) {
      return pole;
    }
  }

  return null;
}

/**
 * Create a polar cap polygon - a ring that covers from a latitude threshold to the pole.
 * Used as the outer ring when a polygon encircles the pole.
 */
export function createPolarCap(pole: 'north' | 'south', threshold = 85): Position[] {
  const lat = pole === 'north' ? threshold : -threshold;
  const points: Position[] = [];
  const step = 30; // Every 30 degrees of longitude

  // Create points from -180 to 150 (not 180) to avoid a 360° jump when closing
  // The ring will close from 150 back to -180, which is only 330° and won't
  // trigger antimeridian detection
  if (pole === 'north') {
    // Counterclockwise: -180 to 150
    for (let lng = -180; lng <= 150; lng += step) {
      points.push([lng, lat]);
    }
  } else {
    // Clockwise: 150 to -180
    for (let lng = 150; lng >= -180; lng -= step) {
      points.push([lng, lat]);
    }
  }

  // Close the ring
  points.push(points[0]);
  return points;
}

/**
 * Clamp a ring to a polar threshold latitude, adding intermediate points
 * along the threshold to avoid "long way around" issues.
 */
export function clampRingToPolarThreshold(ring: Position[], pole: 'north' | 'south', threshold: number): Position[] {
  const polarLat = pole === 'north' ? threshold : -threshold;
  const result: Position[] = [];

  for (let i = 0; i < ring.length; i++) {
    const [lng, lat] = ring[i];
    const prevIdx = (i - 1 + ring.length) % ring.length;
    const [prevLng, prevLat] = ring[prevIdx];

    const isPolar = pole === 'north' ? lat > threshold : lat < -threshold;
    const wasPolar = pole === 'north' ? prevLat > threshold : prevLat < -threshold;

    // If transitioning to/from polar region, add intersection point
    if (isPolar !== wasPolar && i > 0) {
      const t = (polarLat - prevLat) / (lat - prevLat);
      const intersectLng = prevLng + t * (lng - prevLng);
      result.push([intersectLng, polarLat]);
    }

    if (isPolar) {
      // Add intermediate points along polar boundary for large longitude gaps
      if (result.length > 0) {
        const lastLng = result[result.length - 1][0];
        let lngDiff = lng - lastLng;

        // Handle antimeridian wrapping
        if (lngDiff > 180) lngDiff -= 360;
        if (lngDiff < -180) lngDiff += 360;

        if (Math.abs(lngDiff) > 45) {
          const steps = Math.ceil(Math.abs(lngDiff) / 30);
          for (let s = 1; s < steps; s++) {
            let intermediateLng = lastLng + (lngDiff * s) / steps;
            // Normalize to -180 to 180
            if (intermediateLng > 180) intermediateLng -= 360;
            if (intermediateLng < -180) intermediateLng += 360;
            result.push([intermediateLng, polarLat]);
          }
        }
      }
      result.push([lng, polarLat]);
    } else {
      result.push([lng, lat]);
    }
  }

  // Ensure the ring is closed
  if (result.length > 0 && (result[0][0] !== result[result.length - 1][0] || result[0][1] !== result[result.length - 1][1])) {
    result.push([result[0][0], result[0][1]]);
  }

  return result;
}

/**
 * Fix a ring that extends into polar regions.
 *
 * There are two cases:
 * 1. Ring just touches the pole - clamp vertices and add intermediate points
 * 2. Ring encircles the pole - the polygon CONTAINS the pole, so we need to
 *    return a polar cap as outer ring with the original ring as a hole
 *
 * Returns: { outer: Position[], holes: Position[][] }
 */
export function fixPolarRing(ring: Position[], threshold = 85): { outer: Position[]; holes: Position[][] } {
  const pole = hasPolarVertices(ring, threshold);
  if (!pole) {
    return { outer: ring, holes: [] };
  }

  // Check if this ring encircles the pole (contains the pole inside)
  const encircles = encirclesPole(ring, threshold);

  if (encircles) {
    // The polygon contains the pole - we need to represent it as:
    // Outer ring: polar cap (covers from threshold to pole)
    // Hole: the original ring clamped to the threshold
    const polarCap = createPolarCap(encircles, threshold);

    // Clamp the original ring to create the hole
    const clampedRing = clampRingToPolarThreshold(ring, encircles, threshold);

    // Reverse the hole to ensure correct winding (holes wind opposite to outer)
    const reversedHole = [...clampedRing].reverse();

    return { outer: polarCap, holes: [reversedHole] };
  }

  // Ring just touches the pole - clamp and add intermediate points
  const clampedRing = clampRingToPolarThreshold(ring, pole, threshold);
  return { outer: clampedRing, holes: [] };
}

/**
 * Fix a polygon geometry that may cross the antimeridian or poles.
 * This is the main entry point for fixing polygon edge cases.
 *
 * Handles:
 * - Antimeridian crossing (splits polygon at ±180° longitude)
 * - Polar regions (clamps to threshold, handles pole-encircling polygons)
 *
 * @param geometry - The polygon or multipolygon to fix
 * @param polarThreshold - Latitude threshold for polar handling (default 85°)
 * @returns Fixed polygon or multipolygon
 */
export function fixPolygonGeometry(geometry: Polygon | MultiPolygon, polarThreshold = 85): Polygon | MultiPolygon {
  if (geometry.type === 'MultiPolygon') {
    const fixedPolygons: Position[][][] = [];

    for (const polygon of geometry.coordinates) {
      const { outer, holes } = fixPolarRing(polygon[0], polarThreshold);

      if (crossesAntimeridian(outer)) {
        const splitRings = splitRingAtAntimeridian(outer);
        for (const ring of splitRings) {
          // Note: holes are lost when splitting at antimeridian
          // This is acceptable as polar caps with holes rarely cross antimeridian
          fixedPolygons.push([ring]);
        }
      } else {
        fixedPolygons.push([outer, ...holes]);
      }
    }

    return { type: 'MultiPolygon', coordinates: fixedPolygons };
  }

  // Handle Polygon
  const { outer, holes } = fixPolarRing(geometry.coordinates[0], polarThreshold);

  if (!crossesAntimeridian(outer)) {
    return { type: 'Polygon', coordinates: [outer, ...holes] };
  }

  const splitRings = splitRingAtAntimeridian(outer);
  if (splitRings.length === 1) {
    return { type: 'Polygon', coordinates: [splitRings[0], ...holes] };
  }

  // When splitting at antimeridian, we lose the holes (rare edge case)
  return {
    type: 'MultiPolygon',
    coordinates: splitRings.map((ring) => [ring]),
  };
}
