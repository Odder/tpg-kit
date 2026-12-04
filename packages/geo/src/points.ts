/**
 * Point manipulation utilities
 *
 * Shared utilities for working with Point and Coordinate objects.
 * Extracts duplicated functions from Calculator.tsx and other pages.
 *
 * @see REFACTORING_ROADMAP.md Task 1.3
 */

import type { Point, Coordinate } from './types';
import { distance } from './coord-utils';

/**
 * A point's name is one line: each line break, with the spaces around it,
 * becomes a single space. A name holding a line break splits its row when a
 * CSV is read back (the reader goes line by line), and reads as two names
 * anywhere it's shown.
 */
export function oneLine(name: string): string {
  return /[\r\n\u2028\u2029]/.test(name) ? name.replace(/\s*[\r\n\u2028\u2029]+\s*/g, ' ').trim() : name;
}

/**
 * Create a unique key for a point based on coordinates
 * Uses full precision for exact matching
 *
 * @example
 * const key = getPointKey(point);
 * ignoredPoints.add(key);
 */
export function getPointKey(point: { lat: number; lng: number }): string {
  return `${point.lat},${point.lng}`;
}

/**
 * Create a coordinate key with specified decimal precision
 * Useful for cache lookups where exact match isn't needed
 *
 * @param coord - Coordinate to create key for
 * @param precision - Decimal places (default: 6)
 */
export function getCoordKey(coord: { lat: number; lng: number }, precision: number = 6): string {
  return `${coord.lat.toFixed(precision)},${coord.lng.toFixed(precision)}`;
}

/**
 * Remove duplicate points based on coordinates
 * Keeps the first occurrence of each unique coordinate
 *
 * @param points - Array of points to deduplicate
 * @param precision - Decimal places for comparison (default: 6)
 * @returns New array with duplicates removed
 */
export function deduplicatePoints<T extends { lat: number; lng: number }>(points: T[], precision: number = 6): T[] {
  const seen = new Set<string>();
  return points.filter((p) => {
    const key = `${p.lat.toFixed(precision)},${p.lng.toFixed(precision)}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/**
 * Remove points that are within a distance threshold of each other
 * Keeps the first occurrence when points are too close
 *
 * Uses spatial grid indexing for O(n) average performance instead of O(n²)
 *
 * @param points - Array of points to deduplicate
 * @param thresholdMeters - Distance threshold in meters (default: 10)
 * @returns New array with nearby duplicates removed
 */
export function deduplicateByProximity<T extends { lat: number; lng: number }>(points: T[], thresholdMeters: number = 10): T[] {
  if (points.length <= 1) return points;

  const thresholdKm = thresholdMeters / 1000;

  // Cell size in degrees - use conservative estimate
  // At equator: 1 degree ≈ 111km, so threshold/111 gives degrees
  // Use 0.8x to ensure we check neighboring cells for edge cases
  const cellSizeDeg = (thresholdMeters / 111000) * 0.8;
  // Minimum cell size to avoid too many cells for very small thresholds
  const effectiveCellSize = Math.max(cellSizeDeg, 0.0001);

  // Spatial index: grid cell key -> array of points in that cell
  const grid = new Map<string, T[]>();

  // Helper to get cell key for a coordinate
  const getCellKey = (lat: number, lng: number): string => {
    const cellLat = Math.floor(lat / effectiveCellSize);
    const cellLng = Math.floor(lng / effectiveCellSize);
    return `${cellLat},${cellLng}`;
  };

  // Helper to get all neighboring cell keys (including the cell itself)
  const getNeighborKeys = (lat: number, lng: number): string[] => {
    const cellLat = Math.floor(lat / effectiveCellSize);
    const cellLng = Math.floor(lng / effectiveCellSize);
    const keys: string[] = [];
    for (let dLat = -1; dLat <= 1; dLat++) {
      for (let dLng = -1; dLng <= 1; dLng++) {
        keys.push(`${cellLat + dLat},${cellLng + dLng}`);
      }
    }
    return keys;
  };

  const result: T[] = [];

  for (const point of points) {
    // Check only points in neighboring cells
    const neighborKeys = getNeighborKeys(point.lat, point.lng);
    let isTooClose = false;

    for (const key of neighborKeys) {
      const cellPoints = grid.get(key);
      if (cellPoints) {
        for (const existing of cellPoints) {
          if (distance(existing, point) <= thresholdKm) {
            isTooClose = true;
            break;
          }
        }
        if (isTooClose) break;
      }
    }

    if (!isTooClose) {
      result.push(point);
      // Add point to grid
      const cellKey = getCellKey(point.lat, point.lng);
      const cell = grid.get(cellKey);
      if (cell) {
        cell.push(point);
      } else {
        grid.set(cellKey, [point]);
      }
    }
  }

  return result;
}

/**
 * Find a point by matching coordinates with tolerance
 *
 * @param lat - Latitude to match
 * @param lng - Longitude to match
 * @param points - Array of points to search
 * @param tolerance - Maximum difference to consider a match (default: 0.000001)
 * @returns Matching point or null
 */
export function findPointByCoords<T extends { lat: number; lng: number }>(lat: number, lng: number, points: T[], tolerance: number = 0.000001): T | null {
  return points.find((p) => Math.abs(p.lat - lat) < tolerance && Math.abs(p.lng - lng) < tolerance) || null;
}

/**
 * Check if two coordinates are equal (within tolerance)
 *
 * @param a - First coordinate
 * @param b - Second coordinate
 * @param tolerance - Maximum difference (default: 0.000001)
 */
export function coordsEqual(a: { lat: number; lng: number }, b: { lat: number; lng: number }, tolerance: number = 0.000001): boolean {
  return Math.abs(a.lat - b.lat) < tolerance && Math.abs(a.lng - b.lng) < tolerance;
}

/**
 * Count duplicate points in an array
 *
 * @param points - Array of points to check
 * @param precision - Decimal places for comparison (default: 6)
 * @returns Number of duplicates (total - unique)
 */
export function countDuplicates(points: Array<{ lat: number; lng: number }>, precision: number = 6): number {
  const unique = deduplicatePoints(points, precision);
  return points.length - unique.length;
}

/**
 * Group points by their coordinate key
 * Useful for finding which points share the same location
 *
 * @param points - Array of points to group
 * @param precision - Decimal places for grouping (default: 6)
 * @returns Map of coordinate key to array of points at that location
 */
export function groupPointsByLocation<T extends { lat: number; lng: number }>(points: T[], precision: number = 6): Map<string, T[]> {
  const groups = new Map<string, T[]>();

  for (const point of points) {
    const key = `${point.lat.toFixed(precision)},${point.lng.toFixed(precision)}`;
    const existing = groups.get(key) || [];
    existing.push(point);
    groups.set(key, existing);
  }

  return groups;
}

/**
 * Filter points to only include those within a bounding box
 *
 * @param points - Array of points to filter
 * @param bounds - Bounding box [sw, ne] or { minLat, maxLat, minLng, maxLng }
 */
export function filterPointsInBounds<T extends { lat: number; lng: number }>(
  points: T[],
  bounds: [Coordinate, Coordinate] | { minLat: number; maxLat: number; minLng: number; maxLng: number },
): T[] {
  let minLat: number, maxLat: number, minLng: number, maxLng: number;

  if (Array.isArray(bounds)) {
    minLat = Math.min(bounds[0].lat, bounds[1].lat);
    maxLat = Math.max(bounds[0].lat, bounds[1].lat);
    minLng = Math.min(bounds[0].lng, bounds[1].lng);
    maxLng = Math.max(bounds[0].lng, bounds[1].lng);
  } else {
    ({ minLat, maxLat, minLng, maxLng } = bounds);
  }

  return points.filter((p) => p.lat >= minLat && p.lat <= maxLat && p.lng >= minLng && p.lng <= maxLng);
}

/**
 * Calculate bounding box for a set of points
 *
 * @param points - Array of points
 * @returns Bounding box as [sw, ne] or null if empty
 */
export function getBounds(points: Array<{ lat: number; lng: number }>): [Coordinate, Coordinate] | null {
  if (points.length === 0) return null;

  let minLat = Infinity,
    maxLat = -Infinity;
  let minLng = Infinity,
    maxLng = -Infinity;

  for (const p of points) {
    if (p.lat < minLat) minLat = p.lat;
    if (p.lat > maxLat) maxLat = p.lat;
    if (p.lng < minLng) minLng = p.lng;
    if (p.lng > maxLng) maxLng = p.lng;
  }

  return [
    { lat: minLat, lng: minLng },
    { lat: maxLat, lng: maxLng },
  ];
}

/**
 * Create a Point object from a Coordinate
 *
 * @param coord - Coordinate to convert
 * @param description - Optional description
 */
export function createPoint(coord: Coordinate, description?: string): Point {
  return {
    lat: coord.lat,
    lng: coord.lng,
    description,
  };
}

/**
 * Extract just the coordinate from a Point
 */
export function toCoordinate(point: { lat: number; lng: number }): Coordinate {
  return { lat: point.lat, lng: point.lng };
}
