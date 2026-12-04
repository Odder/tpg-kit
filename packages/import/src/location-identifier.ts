/**
 * Location identifier: country labels for coordinates ("🇺🇸 United States").
 * A thin layer over the geocoder (lib/geo/geocoder.ts), which owns the map
 * and the lookup; this adds flags and the "lat,lng" keyed batch shape.
 */

import { geocode, geocoderReady, loadGeocoder, type Place } from '@tpg-kit/geocoder';
import { startTimer, logBatch } from '@tpg-kit/base';

// Location info for a point
export interface LocationInfo {
  countryCode: string; // ISO 3166-1 alpha-2 ('' when several countries claim it, or none)
  /** Every country claiming the spot, the one holding it first ([] for Bir Tawil). */
  claims: string[];
  countryName: string;
  regionName?: string; // First-level admin division (state/province)
  flag: string; // Flag emoji
  formatted: string; // "🇺🇸 United States, California"
}

// ISO 3166-1 alpha-2 country code to display name
// Pure name/flag helpers live in a dependency-free module so the generator and
// the offline verifier can use them without pulling in WASM. Imported for local
// use and re-exported to keep existing importers working.
import { getCountryName, countryCodeToFlag } from '@tpg-kit/geo';
export { getCountryName, countryCodeToFlag };

function toInfo(place: Place | null): LocationInfo | null {
  if (!place) return null;
  const flag = place.claims.length ? place.claims.map(countryCodeToFlag).join('') : countryCodeToFlag('');
  return {
    countryCode: place.code,
    claims: place.claims,
    countryName: place.name,
    flag,
    formatted: `${flag} ${place.name}`,
  };
}

const keyOf = (lat: number, lng: number) => `${lat.toFixed(4)},${lng.toFixed(4)}`;

/** The country (or claimants) at a coordinate, or null for open sea. Loads the map if needed. */
export async function identifyLocation(lat: number, lng: number): Promise<LocationInfo | null> {
  await loadGeocoder();
  return toInfo(geocode(lat, lng));
}

/**
 * Identify locations for many points at once.
 * Returns a Map keyed by "lat,lng" with 4 decimal precision.
 */
export async function identifyLocationsBatch(coords: Array<{ lat: number; lng: number }>): Promise<Map<string, LocationInfo | null>> {
  const results = new Map<string, LocationInfo | null>();
  if (coords.length === 0) return results;
  // Timed after the map is in: callers that arrive while it loads all wait on
  // the one load (logged once, by loadGeocoder), not a load of their own.
  await loadGeocoder();
  const timer = startTimer('LOCATION', 'identifyLocationsBatch');
  let identified = 0;
  for (const { lat, lng } of coords) {
    const info = toInfo(geocode(lat, lng));
    if (info) identified++;
    results.set(keyOf(lat, lng), info);
  }
  logBatch('identifyLocationsBatch', coords.length, timer.elapsed(), { identified });
  timer.stop({ total: coords.length, identified });
  return results;
}

/**
 * @deprecated Use identifyLocationsBatch
 */
export async function identifyLocations(
  points: Array<{ lat: number; lng: number }>,
  _onProgress?: (percent: number) => void,
): Promise<Map<string, LocationInfo | null>> {
  return identifyLocationsBatch(points);
}

/** Start loading the map early to cut latency later (fire and forget). */
export function preloadBoundaries(): void {
  void loadGeocoder();
}

/** Lookups answer as of now (the map is loaded). */
export function areBoundariesLoaded(): boolean {
  return geocoderReady.get();
}

/**
 * Enrich points with location data
 * Modifies points in place and returns the same array
 */
export async function enrichPointsWithLocation(
  points: Array<{ lat: number; lng: number; location?: string }>,
  onProgress?: (percent: number) => void,
): Promise<void> {
  if (points.length === 0) return;
  if (!(await loadGeocoder())) {
    console.warn('[LocationID] No country map loaded, skipping enrichment');
    return;
  }
  const timer = startTimer('LOCATION', 'enrichPointsWithLocation'); // after the (shared) load, as above
  let skipped = 0;
  for (const point of points) {
    if (point.location) {
      skipped++;
      continue;
    }
    const info = toInfo(geocode(point.lat, point.lng));
    if (info) point.location = info.formatted;
  }
  onProgress?.(100);
  const withLocation = points.filter((p) => p.location).length;
  logBatch('enrichPointsWithLocation', points.length, timer.elapsed(), { enriched: withLocation, skipped });
  timer.stop({ points: points.length, enriched: withLocation, skipped });
}
