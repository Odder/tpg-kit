/**
 * useLocationCache - Shared hook for location caching across pages
 *
 * Provides reactive location cache with batch prefetching capabilities.
 * Extracts duplicated pattern from Calculator.tsx, Analysis.tsx, and CsvEditor.tsx
 *
 * @see REFACTORING_ROADMAP.md Task 1.1
 */

import { createSignal, untrack } from 'solid-js';
import { identifyLocationsBatch, type LocationInfo } from '@tpg-kit/import';

export type { LocationInfo };

/**
 * Coordinate key format used for cache lookups
 * Uses 4 decimal places to match location-identifier precision
 */
function getCoordKey(coord: { lat: number; lng: number }): string {
  return `${coord.lat.toFixed(4)},${coord.lng.toFixed(4)}`;
}

/**
 * Hook for managing location cache with batch prefetching
 *
 * @example
 * ```tsx
 * const { getLocation, getLocationInfo, prefetchLocations } = useLocationCache();
 *
 * // Prefetch locations for results
 * createEffect(() => {
 *   const results = finderResults();
 *   prefetchLocations(results.flatMap(r => [r.pointA, r.pointB, r.midpoint]));
 * });
 *
 * // Read from cache (returns formatted string)
 * const location = getLocation(result.midpoint);
 *
 * // Read full info (returns LocationInfo | null | undefined)
 * const info = getLocationInfo(point);
 * ```
 */
export function useLocationCache() {
  // Store full LocationInfo for maximum flexibility
  const [cache, setCache] = createSignal<Map<string, LocationInfo | null>>(new Map());

  /**
   * Get formatted location string from cache
   * Returns undefined if not yet cached, null if cached but no location found
   */
  function getLocation(coord: { lat: number; lng: number }): string | undefined {
    const key = getCoordKey(coord);
    const cached = cache().get(key);
    if (cached === undefined) return undefined;
    return cached?.formatted ?? undefined;
  }

  /**
   * Get full LocationInfo from cache
   * Returns undefined if not yet cached
   */
  function getLocationInfo(coord: { lat: number; lng: number }): LocationInfo | null | undefined {
    const key = getCoordKey(coord);
    const cached = cache().get(key);
    // Distinguish between "not cached" (undefined) and "cached as null" (in ocean)
    if (!cache().has(key)) return undefined;
    return cached;
  }

  /**
   * Check if a coordinate is in the cache
   */
  function isCached(coord: { lat: number; lng: number }): boolean {
    return cache().has(getCoordKey(coord));
  }

  /**
   * Prefetch locations for multiple coordinates
   * Only fetches coordinates not already in cache
   * Updates cache reactively when results arrive
   *
   * @param coords - Array of coordinates to prefetch
   * @param limit - Optional limit on how many to prefetch (default: all)
   */
  function prefetchLocations(coords: Array<{ lat: number; lng: number }>, limit?: number): void {
    // Read cache without creating reactive dependency
    const currentCache = untrack(() => cache());

    // Filter to uncached coordinates
    const uncached = coords.filter((c) => !currentCache.has(getCoordKey(c)));

    if (uncached.length === 0) return;

    // Apply limit if specified
    const toFetch = limit ? uncached.slice(0, limit) : uncached;

    // Batch lookup (async)
    identifyLocationsBatch(toFetch).then((results) => {
      setCache((prev) => {
        const next = new Map(prev);
        for (const [key, info] of results) {
          next.set(key, info);
        }
        return next;
      });
    });
  }

  /**
   * Prefetch locations for result objects (convenience method)
   * Extracts pointA, pointB, and midpoint from each result
   *
   * @param results - Array of results with pointA, pointB, midpoint
   * @param limit - Max results to process (default: 20)
   */
  function prefetchResultLocations(
    results: Array<{
      pointA: { lat: number; lng: number };
      pointB: { lat: number; lng: number };
      midpoint: { lat: number; lng: number };
    }>,
    limit: number = 20,
  ): void {
    const coords: Array<{ lat: number; lng: number }> = [];

    for (const result of results.slice(0, limit)) {
      coords.push(result.pointA, result.pointB, result.midpoint);
    }

    prefetchLocations(coords);
  }

  /**
   * Clear the entire cache
   */
  function clearCache(): void {
    setCache(new Map());
  }

  /**
   * Get current cache size
   */
  function cacheSize(): number {
    return cache().size;
  }

  return {
    // Primary accessors
    getLocation,
    getLocationInfo,
    isCached,

    // Prefetching
    prefetchLocations,
    prefetchResultLocations,

    // Cache management
    clearCache,
    cacheSize,
  };
}

/**
 * Standalone utility to get coordinate key
 * Useful when you need the key format outside the hook
 */
export { getCoordKey };
