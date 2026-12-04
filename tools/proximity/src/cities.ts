/**
 * City Combination Finder
 * Finds the best city pairs where both players may have visited,
 * ranked by midpoint distance to a target coordinate.
 */

import { getDistance } from '@tpg-kit/geo';
import type { Coordinate } from '@tpg-kit/geo';
import { installedSite } from '@tpg-kit/shell';

const GRID_SIZE = 5; // Degrees per grid cell (must match build script)
// The site's data folder (site.platform.dataUrl, where @tpg-kit/geodata's data/ is served, D58), read at
// each call. A site without one has no city data: the dirs are null, and a load fails as an unreachable
// fetch does (loadCityData returns false).
const BASE_URL = (): string | null => installedSite().platform?.dataUrl ?? null;
const cityDir = (name: string): string | null => {
  const base = BASE_URL();
  return base === null ? null : `${base}${name}`;
};

export type CityDataset = 'top200' | 'full';

const DATASETS: Record<CityDataset, { readonly dir: string | null; name: string }> = {
  top200: {
    get dir() {
      return cityDir('city-data');
    },
    name: 'Top 200 Cities',
  },
  full: {
    get dir() {
      return cityDir('city-data-full');
    },
    name: 'Full (1000+ Cities)',
  },
};

export interface City {
  n: string; // name
  lat: number;
  lng: number;
}

export interface CityPair {
  cityA: City;
  cityB: City;
  midpoint: Coordinate;
  distanceAB: number;
  distanceToTarget: number;
}

// Module state per dataset
const dataState: Record<
  CityDataset,
  {
    cities: City[];
    gridIndex: Record<string, number>;
    gridCache: Map<string, number[][]>;
    isLoaded: boolean;
  }
> = {
  top200: { cities: [], gridIndex: {}, gridCache: new Map(), isLoaded: false },
  full: { cities: [], gridIndex: {}, gridCache: new Map(), isLoaded: false },
};

/**
 * Load cities and grid index for a dataset
 */
export async function loadCityData(dataset: CityDataset = 'top200'): Promise<boolean> {
  const state = dataState[dataset];
  if (state.isLoaded) return true;

  try {
    // Inside the try: before a site is installed, reading the folder throws, and the load fails as an
    // unreachable fetch does.
    const dataDir = DATASETS[dataset].dir;
    if (dataDir === null) throw new Error('the site has no data folder');
    const [citiesRes, indexRes] = await Promise.all([fetch(`${dataDir}/cities.json`), fetch(`${dataDir}/index.json`)]);

    if (!citiesRes.ok || !indexRes.ok) {
      console.error(`Failed to load ${dataset} city data`);
      return false;
    }

    state.cities = await citiesRes.json();
    state.gridIndex = await indexRes.json();
    state.isLoaded = true;

    console.log(`Loaded ${state.cities.length} cities, ${Object.keys(state.gridIndex).length} grid cells (${dataset})`);
    return true;
  } catch (error) {
    console.error(`Error loading ${dataset} city data:`, error);
    return false;
  }
}

/**
 * Get all loaded cities for a dataset
 */
export function getCities(dataset: CityDataset = 'top200'): City[] {
  return dataState[dataset].cities;
}

/**
 * Get city count for a dataset
 */
export function getCityCount(dataset: CityDataset = 'top200'): number {
  return dataState[dataset].cities.length;
}

/**
 * Check if dataset is loaded
 */
export function isDatasetLoaded(dataset: CityDataset): boolean {
  return dataState[dataset].isLoaded;
}

/**
 * Get dataset info
 */
export function getDatasetInfo(dataset: CityDataset) {
  return DATASETS[dataset];
}

/**
 * Load a grid file (with caching)
 */
async function loadGridFile(dataset: CityDataset, gridKey: string): Promise<number[][]> {
  const state = dataState[dataset];
  if (state.gridCache.has(gridKey)) {
    return state.gridCache.get(gridKey)!;
  }

  const dataDir = DATASETS[dataset].dir;

  try {
    const res = await fetch(`${dataDir}/grid_${gridKey}.json`);
    if (!res.ok) return [];
    const data = await res.json();
    state.gridCache.set(gridKey, data);
    return data;
  } catch (error) {
    console.error(`Error loading grid ${gridKey}:`, error);
    return [];
  }
}

/**
 * Get all grid keys within a radius of a target
 */
function getNearbyGridKeys(gridIndex: Record<string, number>, lat: number, lng: number, radiusKm: number): string[] {
  const keys: string[] = [];

  const latDelta = radiusKm / 111;
  const lngDelta = radiusKm / (111 * Math.cos((lat * Math.PI) / 180));

  const minLat = lat - latDelta;
  const maxLat = lat + latDelta;
  const minLng = lng - lngDelta;
  const maxLng = lng + lngDelta;

  const minLatBucket = Math.floor((minLat + 90) / GRID_SIZE);
  const maxLatBucket = Math.floor((maxLat + 90) / GRID_SIZE);
  const minLngBucket = Math.floor((minLng + 180) / GRID_SIZE);
  const maxLngBucket = Math.floor((maxLng + 180) / GRID_SIZE);

  const maxLngBuckets = Math.ceil(360 / GRID_SIZE);

  for (let latB = minLatBucket; latB <= maxLatBucket; latB++) {
    for (let lngB = minLngBucket; lngB <= maxLngBucket; lngB++) {
      let normalizedLngB = lngB;
      if (normalizedLngB < 0) normalizedLngB += maxLngBuckets;
      if (normalizedLngB >= maxLngBuckets) normalizedLngB -= maxLngBuckets;

      const key = `${latB}_${normalizedLngB}`;
      if (gridIndex[key]) {
        keys.push(key);
      }
    }
  }

  return keys;
}

/**
 * Find best city combinations for a target coordinate
 */
export async function findBestCityPairs(target: Coordinate, dataset: CityDataset = 'top200', maxResults: number = 50): Promise<CityPair[]> {
  const state = dataState[dataset];

  if (!state.isLoaded) {
    const loaded = await loadCityData(dataset);
    if (!loaded) return [];
  }

  const searchRadii = [500, 1000, 2000, 5000, 10000, 20000];
  let allCandidates: number[][] = [];

  // Progressively expand search radius until we have enough candidates
  for (const radius of searchRadii) {
    const nearbyKeys = getNearbyGridKeys(state.gridIndex, target.lat, target.lng, radius);

    if (nearbyKeys.length === 0) continue;

    const gridPromises = nearbyKeys.map((key) => loadGridFile(dataset, key));
    const gridData = await Promise.all(gridPromises);

    allCandidates = [];
    for (const pairs of gridData) {
      for (const pair of pairs) {
        allCandidates.push(pair);
      }
    }

    if (allCandidates.length >= maxResults) {
      break;
    }
  }

  // Convert to CityPair objects and calculate distances
  const results: CityPair[] = allCandidates.map((pair) => {
    const [idxA, idxB, midLat, midLng, distAtoB] = pair;
    const cityA = state.cities[idxA];
    const cityB = state.cities[idxB];
    const midpoint = { lat: midLat, lng: midLng };
    const distanceToTarget = getDistance(target, midpoint);

    return {
      cityA,
      cityB,
      midpoint,
      distanceAB: distAtoB,
      distanceToTarget,
    };
  });

  // Sort by distance to target
  results.sort((a, b) => a.distanceToTarget - b.distanceToTarget);

  return results.slice(0, maxResults);
}
