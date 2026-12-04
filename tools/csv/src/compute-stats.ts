// Compute the country/continent breakdown for a set of points.
//
// Runs entirely client-side via the existing WASM-backed reverse geocoder
// (src/lib/data/location-identifier.ts), which handles 20k points easily.
//
// Stats produced here are for display only — the Worker trusts whatever the
// client sends. The blast radius of fudging "X countries" in the library is
// vanity, not security; the actual CSV bytes are still validated server-side.

import { identifyLocationsBatch, preloadBoundaries, areBoundariesLoaded } from '@tpg-kit/import';
import { continentForCountry, type ContinentCode } from '@tpg-kit/geo';

export interface CommunityStats {
  point_count: number;
  countries: string[]; // ISO 3166-1 alpha-2, sorted
  country_count: number;
  continents: ContinentCode[]; // sorted
  continent_count: number;
}

/**
 * Run reverse geocoding over `points` and aggregate the country + continent
 * coverage. `point_count` is just `points.length` — points that fall in the
 * ocean (no country) still count toward the total but contribute no
 * country/continent.
 */
export async function computeCommunityStats(points: Array<{ lat: number; lng: number }>): Promise<CommunityStats> {
  if (points.length === 0) {
    return {
      point_count: 0,
      countries: [],
      country_count: 0,
      continents: [],
      continent_count: 0,
    };
  }

  // Make sure boundaries are loaded before identifyLocationsBatch runs.
  // preloadBoundaries() is fire-and-forget; if it hasn't completed yet,
  // identifyLocationsBatch will fall back to its own loader.
  if (!areBoundariesLoaded()) {
    preloadBoundaries();
  }

  const locations = await identifyLocationsBatch(points);

  const countries = new Set<string>();
  const continents = new Set<ContinentCode>();

  for (const info of locations.values()) {
    if (!info?.countryCode) continue;
    countries.add(info.countryCode.toUpperCase());
    const continent = continentForCountry(info.countryCode);
    if (continent) continents.add(continent);
  }

  const sortedCountries = [...countries].sort();
  const sortedContinents = [...continents].sort() as ContinentCode[];

  return {
    point_count: points.length,
    countries: sortedCountries,
    country_count: sortedCountries.length,
    continents: sortedContinents,
    continent_count: sortedContinents.length,
  };
}
