import { createSignal, createMemo, type Accessor } from 'solid-js';
import { parseGeoFile, fetchMyMapsGeoJson } from './my-maps';
import { extractPolygons, buildPolygonIndex, classifyPoints, filterPointsByInsideSet, type PolygonIndex } from '@tpg-kit/geo';
import type { Point } from '@tpg-kit/geo';
import { appMemo } from '@tpg-kit/solid';

// Polygon-only features (for filtering)
const [polygonFilterData, setPolygonFilterData] = createSignal<GeoJSON.FeatureCollection | null>(null);
// Full parsed data (for map rendering with all features including lines/points)
const [polygonFilterRawData, setPolygonFilterRawData] = createSignal<GeoJSON.FeatureCollection | null>(null);
const [polygonFilterFileName, setPolygonFilterFileName] = createSignal<string | null>(null);
const [polygonFilterVisible, setPolygonFilterVisible] = createSignal(false);
const [polygonFilterMode, setPolygonFilterModeInternal] = createSignal<'inside' | 'outside'>(
  (() => {
    try {
      return (localStorage.getItem('tpg_polygon_filter_mode') as 'inside' | 'outside') || 'inside';
    } catch {
      return 'inside' as const;
    }
  })(),
);
function setPolygonFilterMode(mode: 'inside' | 'outside') {
  setPolygonFilterModeInternal(mode);
  try {
    localStorage.setItem('tpg_polygon_filter_mode', mode);
  } catch {}
}
const [polygonFilterActive, setPolygonFilterActive] = createSignal(false);
const [polygonFilterLoading, setPolygonFilterLoading] = createSignal(false);

/**
 * Precomputed spatial index — built once when polygonFilterData changes.
 * Builds a grid index (~ms) instead of unioning polygons (~seconds).
 */
const polygonFilterIndex = appMemo((): PolygonIndex | null => {
  const data = polygonFilterData();
  if (!data || data.features.length === 0) return null;
  console.time('[PolygonFilter] buildIndex');
  const index = buildPolygonIndex(data);
  console.timeEnd('[PolygonFilter] buildIndex');
  console.log(`[PolygonFilter] Index built: ${index.polygonCount} polygons`);
  return index;
});

export async function loadPolygonFilterFile(file: File): Promise<void> {
  setPolygonFilterLoading(true);
  try {
    const raw = await parseGeoFile(file);
    const polygons = extractPolygons(raw);
    if (polygons.features.length === 0) {
      throw new Error('No polygon features found in file');
    }
    setPolygonFilterRawData(raw);
    setPolygonFilterData(polygons);
    setPolygonFilterFileName(file.name);
    setPolygonFilterVisible(true);
    setPolygonFilterActive(true);
    console.log(`[PolygonFilter] Loaded ${file.name}: ${polygons.features.length} polygon(s)`);
  } finally {
    setPolygonFilterLoading(false);
  }
}

export async function loadPolygonFilterFromMyMaps(url: string): Promise<void> {
  setPolygonFilterLoading(true);
  try {
    const raw = await fetchMyMapsGeoJson(url);
    const polygons = extractPolygons(raw);
    if (polygons.features.length === 0) {
      throw new Error('No polygon features found in My Maps data');
    }
    setPolygonFilterRawData(raw);
    setPolygonFilterData(polygons);
    setPolygonFilterFileName('My Maps');
    setPolygonFilterVisible(true);
    setPolygonFilterActive(true);
    try {
      localStorage.setItem('tpg_polygon_filter_url', url.trim());
    } catch {}
    console.log(`[PolygonFilter] Loaded from My Maps: ${polygons.features.length} polygon(s)`);
  } finally {
    setPolygonFilterLoading(false);
  }
}

export function clearPolygonFilter(): void {
  setPolygonFilterData(null);
  setPolygonFilterRawData(null);
  setPolygonFilterFileName(null);
  setPolygonFilterVisible(false);
  setPolygonFilterActive(false);
  try {
    localStorage.removeItem('tpg_polygon_filter_url');
  } catch {}
}

/** Restore polygon filter from localStorage on app start */
export function restorePolygonFilter(): void {
  try {
    const url = localStorage.getItem('tpg_polygon_filter_url');
    if (url) {
      loadPolygonFilterFromMyMaps(url).catch((e) => {
        console.warn('[PolygonFilter] Failed to restore filter:', e);
        localStorage.removeItem('tpg_polygon_filter_url');
      });
    }
  } catch {}
}

export function promptPolygonFilterUpload(): void {
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = '.kml,.kmz,.geojson,.json';
  input.onchange = async () => {
    const file = input.files?.[0];
    if (file) {
      try {
        await loadPolygonFilterFile(file);
      } catch (e) {
        console.error('[PolygonFilter] Failed to load file:', e);
        alert(`Failed to load file: ${e instanceof Error ? e.message : 'Unknown error'}`);
      }
    }
  };
  input.click();
}

/**
 * Create a memo that precomputes which points are inside the polygon filter.
 * The expensive classification only re-runs when `points` or the polygon data changes.
 * Mode flips (inside/outside) are free — just a Set lookup with inverted logic.
 */
export function usePolygonInsideSet(points: Accessor<Point[]>): Accessor<Set<string>> {
  return createMemo(() => {
    const index = polygonFilterIndex();
    const pts = points();
    if (!index || pts.length === 0) return new Set<string>();
    console.time('[PolygonFilter] classify');
    const result = classifyPoints(pts, index);
    console.timeEnd('[PolygonFilter] classify');
    return result;
  });
}

/**
 * Apply polygon filter using a precomputed inside-set.
 * This is cheap — just Set lookups, no geometry.
 */
export function applyPolygonFilter(points: Point[], insideSet?: Set<string>): Point[] {
  if (!polygonFilterActive()) return points;
  const set = insideSet;
  if (!set || set.size === 0) {
    // No precomputed set — check if there's even a polygon loaded
    const index = polygonFilterIndex();
    if (!index) return points;
    // Fallback: classify on the fly (shouldn't happen in normal flow)
    const computed = classifyPoints(points, index);
    return filterPointsByInsideSet(points, computed, polygonFilterMode());
  }
  return filterPointsByInsideSet(points, set, polygonFilterMode());
}

export {
  polygonFilterData,
  polygonFilterRawData,
  polygonFilterFileName,
  polygonFilterVisible,
  setPolygonFilterVisible,
  polygonFilterMode,
  setPolygonFilterMode,
  polygonFilterActive,
  setPolygonFilterActive,
  polygonFilterLoading,
};

// Restored at the site's start, not on module load (D47):
// the tool's start() calls restorePolygonFilter() (../start.ts).
