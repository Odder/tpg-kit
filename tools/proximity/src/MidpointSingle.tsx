import { createEffect, createMemo, createSignal, onSettled, Show } from 'solid-js';
import { usePageTitle } from '@tpg-kit/solid';
import { installedSite } from '@tpg-kit/shell';
import { initWasm, isWasmReady, wasmComputeAllMidpointsFast, wasmFindTopMidpoints, type MidpointDataView } from '@tpg-kit/geo-wasm';
import { loadGeocoder } from '@tpg-kit/geocoder';
import { initDelusional, isDelusionalReady, delusionalFindTopMidpoints } from '@tpg-kit/geo-wasm';
import { initGpu, isGpuReady, isGpuAvailable } from '@tpg-kit/geo-gpu';
import { gpuFindTopMidpoints } from '@tpg-kit/geo-gpu';
import { computeBackend, setSettings, mapTheme } from '@tpg-kit/shell/settings';
import type { PopupData, ClickedPoint, ClickedMidpoint, ClickedReflection } from '@tpg-kit/map';
import { Card, CollapsibleSidebar } from '@tpg-kit/ui';
import { BackendSuggestionModal } from '@tpg-kit/widgets';
import { AddPointModal } from '@tpg-kit/widgets';
import { ImportModal } from '@tpg-kit/widgets';
import { VoronoiWarningModal } from '@tpg-kit/widgets';
import { useVoronoiGate } from '@tpg-kit/widgets';
import { SingleMode, SingleMap } from './midpoint/single';
import { generateMergedContours } from './midpoint/tools';
import { formatCoordinate } from '@tpg-kit/geo';
import { calculateReflection, getMidpoint, getDistance, ANTIPODAL_THRESHOLD_KM } from '@tpg-kit/geo';
import { useLocationCache } from '@tpg-kit/widgets';
import { getPointKey, deduplicatePoints } from '@tpg-kit/geo';
import { startTimer, logMemo, detectExcessiveCalls } from '@tpg-kit/base';
import { midpointTargets } from './stores/targets';
import { ClassicNote } from './analysis/ClassicNote';
import {
  applyPolygonFilter,
  usePolygonInsideSet,
  polygonFilterActive,
  polygonFilterMode,
  polygonFilterData,
  loadPolygonFilterFromMyMaps,
  setPolygonFilterMode as setPolygonMode,
} from './stores/polygon-filter';
import { useLocation } from '@solidjs/router';
import { decodeURLState, hasURLState, urlTypeToTargetMode, urlTargetsToImportEntries, midToMyMapsUrl, type URLState } from '@tpg-kit/links';
import { loadFromMyMapsUrl } from './stores/kml-overlay';

const { targets, validTargets, firstTargetCoord, setTargetCoord, loadTargets, bulkImportTargets, setTargetMode, setCircleRadius, saveTargetModeSettings } =
  midpointTargets;
import type { Coordinate, Point, CombinationResult } from '@tpg-kit/geo';

// Layer visibility settings for Single mode
interface SingleLayerSettings {
  showTarget: boolean;
  showPoints: boolean;
  showIgnoredPoints: boolean; // Show ignored points with distinct styling
  showMidpoints: boolean;
  showPaths: boolean;
  showAllPaths: boolean; // Show arcs for all visible midpoints
  showVoronoi: boolean;
  showReflections: boolean;
  showContour: boolean;
  contourMode: 'auto' | 'manual';
  contourManualDist: number;
  midpointsLimit: number; // 0 = show all
  minDistanceKm: number; // 0 = no minimum
  voronoiOpacity: number; // cell fill opacity in percent (5-100)
}

const DEFAULT_FINDER_LAYERS: SingleLayerSettings = {
  showTarget: true,
  showPoints: true,
  showIgnoredPoints: true,
  showMidpoints: true,
  showPaths: true,
  showAllPaths: false,
  showVoronoi: false,
  showReflections: false,
  showContour: false,
  contourMode: 'auto',
  contourManualDist: 500,
  midpointsLimit: 100, // Default to 100 for performance
  minDistanceKm: 0,
  voronoiOpacity: 25,
};

// Performance thresholds
const LARGE_DATASET_THRESHOLD = 100_000; // Combinations count
const MAX_LIMIT_FOR_LARGE_DATASETS = 1000;
const BACKEND_SUGGESTION_THRESHOLD = 1_000_000_000; // Suggest faster backend above 1B combinations

export function MidpointSingle() {
  usePageTitle('Midpoint · Single', installedSite().name);
  const location = useLocation();

  // URL import state
  const [importState, setImportState] = createSignal<URLState | null>(null);
  const [importOpen, setImportOpen] = createSignal(false);

  function handleImportApply(state: URLState) {
    if (state.targets) {
      const entries = urlTargetsToImportEntries(state.targets);
      bulkImportTargets(entries);
      const mode = urlTypeToTargetMode(state.targets.type);
      setTargetMode(mode);
      if (mode === 'circle' && state.targets.entries[0]?.length >= 3) {
        setCircleRadius(state.targets.entries[0][2]);
      }
      saveTargetModeSettings();
    }
    if (state.view) {
      try {
        localStorage.setItem('tpg_import_view', JSON.stringify(state.view));
      } catch {}
    }
    if (state.style) {
      try {
        localStorage.setItem('tpg_map_tile_style', state.style);
      } catch {}
    }
    if (state.projection) {
      try {
        localStorage.setItem('tpg_map_projection', state.projection);
      } catch {}
    }
    if (state.filter) {
      const url = midToMyMapsUrl(state.filter.mid);
      setPolygonMode(state.filter.mode === 'o' ? 'outside' : 'inside');
      loadPolygonFilterFromMyMaps(url).catch((e) => console.warn('[Import] Filter load failed:', e));
    }
    if (state.overlay) {
      const url = midToMyMapsUrl(state.overlay.mid);
      loadFromMyMapsUrl(url).catch((e) => console.warn('[Import] Overlay load failed:', e));
    }
  }

  // Target comes from shared store
  const target = firstTargetCoord;

  // All valid target coords for multi-target scoring
  const allTargetCoords = createMemo(() => validTargets().map((t) => t.coord));

  // Picking target state
  const [pickingTargetId, setPickingTargetId] = createSignal<string | null>(null);
  const [pickingField, setPickingField] = createSignal<'coord' | 'lineEnd' | null>(null);

  // Source points
  const [sourcePoints, setSourcePoints] = createSignal<Point[]>([]);

  // Secondary points
  const [secondaryPoints, setSecondaryPoints] = createSignal<Point[]>([]);

  // Custom list names (with persistence)
  const [listAName, setListAName] = createSignal(localStorage.getItem('tpg_list_a_name') || 'List A');
  const [listBName, setListBName] = createSignal(localStorage.getItem('tpg_list_b_name') || 'List B');

  function updateListAName(name: string) {
    const trimmed = name.trim() || 'List A';
    setListAName(trimmed);
    localStorage.setItem('tpg_list_a_name', trimmed);
  }

  function updateListBName(name: string) {
    const trimmed = name.trim() || 'List B';
    setListBName(trimmed);
    localStorage.setItem('tpg_list_b_name', trimmed);
  }

  // Results
  const [selectedIndexSignal, setSelectedIndexInternal] = createSignal<number>(-1);
  // Store the actual selected result (for map clicks that may not be in results)
  const [selectedMapResult, setSelectedMapResult] = createSignal<CombinationResult | null>(null);

  // Accessor for reading the selected index
  const selectedIndex = () => selectedIndexSignal();

  // Wrapper to clear map result when setting leaderboard index
  function setSelectedIndex(value: number | ((prev: number) => number)) {
    if (typeof value === 'function') {
      setSelectedIndexInternal((prev) => {
        const newValue = value(prev);
        if (newValue >= 0) {
          setSelectedMapResult(null);
        }
        return newValue;
      });
    } else {
      setSelectedIndexInternal(value);
      if (value >= 0) {
        setSelectedMapResult(null);
      }
    }
  }

  // Layer visibility settings
  const [layers, setLayers] = createSignal<SingleLayerSettings>(
    (() => {
      try {
        const stored = localStorage.getItem('tpg_midpoint_single_layers');
        if (stored) {
          return { ...DEFAULT_FINDER_LAYERS, ...JSON.parse(stored) };
        }
      } catch {}
      return DEFAULT_FINDER_LAYERS;
    })(),
  );

  // Persist layers to localStorage
  createEffect(layers, (currentLayers) => {
    try {
      localStorage.setItem('tpg_midpoint_single_layers', JSON.stringify(currentLayers));
    } catch {}
  });

  // Helper to update a specific layer
  function updateLayer<K extends keyof SingleLayerSettings>(key: K, value: SingleLayerSettings[K]) {
    setLayers((prev) => ({ ...prev, [key]: value }));
  }

  // Derived layer accessors for convenience
  const showReflections = () => layers().showReflections;

  // Memoize midpointsLimit and minDistanceKm to avoid triggering re-computation when other layer settings change
  const midpointsLimit = createMemo(() => layers().midpointsLimit || 100);
  const minDistanceKm = createMemo(() => layers().minDistanceKm || 0);

  /**
   * Enforce performance limits when datasets are large.
   * Called when data is loaded to auto-cap the limit.
   */
  function enforcePerformanceLimits(listASize: number, listBSize: number) {
    const combinations = listASize * listBSize;
    if (combinations > LARGE_DATASET_THRESHOLD) {
      // The updater gets the newest settings: this runs from an effect and from the pickers' callbacks.
      setLayers((prev) => {
        const currentLimit = prev.midpointsLimit;
        if (!(currentLimit > MAX_LIMIT_FOR_LARGE_DATASETS || currentLimit === 0)) return prev;
        console.log(`[TeamTPG] Large dataset (${combinations.toLocaleString('en-US')} combinations) - capping limit to ${MAX_LIMIT_FOR_LARGE_DATASETS}`);
        return { ...prev, midpointsLimit: MAX_LIMIT_FOR_LARGE_DATASETS };
      });
    }
  }

  // Distance simulation state (goodness metric)
  const [isDistanceSimulating, setIsDistanceSimulating] = createSignal(false);
  const [distanceSimProgress, setDistanceSimProgress] = createSignal(0);
  const [distanceSimResult, setDistanceSimResult] = createSignal<{
    avgDistance: number;
    avgLandDistance: number;
    samples: number;
    landSamples: number;
  } | null>(null);
  const [distanceSampleCount, setDistanceSampleCount] = createSignal(5000);

  // Map interaction mode - null means no click-to-set active
  const [clickMode, setClickMode] = createSignal<'target' | 'pointA' | 'pointB' | null>(null);

  // Manual "add point" entry modal (opened with the P key)
  const [manualAddOpen, setManualAddOpen] = createSignal(false);

  // Keyboard shortcuts for adding points
  onSettled(() => {
    function handleKeyDown(e: KeyboardEvent) {
      // Don't trigger if user is typing in an input or modal is open
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      if (manualAddOpen()) return; // Modal is open

      // Escape cancels any active mode
      if (e.key === 'Escape') {
        setClickMode(null);
        return;
      }

      // 'p' key - open the add-point entry modal
      if (e.key === 'p' || e.key === 'P') {
        e.preventDefault();
        setManualAddOpen(true);
        return;
      }
    }

    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  });

  // Popup state for metadata display
  const [popupData, setPopupData] = createSignal<PopupData | null>(null);
  const [popupPos, setPopupPos] = createSignal<{ x: number; y: number } | null>(null);

  // Ignored points (keyed by lat,lng string for uniqueness)
  const [ignoredPointsA, setIgnoredPointsA] = createSignal<Set<string>>(new Set());
  const [ignoredPointsB, setIgnoredPointsB] = createSignal<Set<string>>(new Set());

  // Clicked point for context menu
  const [clickedPoint, setClickedPoint] = createSignal<ClickedPoint | null>(null);
  const [clickedMidpoint, setClickedMidpoint] = createSignal<ClickedMidpoint | null>(null);
  const [clickedReflection, setClickedReflection] = createSignal<ClickedReflection | null>(null);

  // Filter results by a specific point
  const [filterPoint, setFilterPoint] = createSignal<{ point: Point; listType: 'A' | 'B' } | null>(null);

  // Location cache hook
  const { getLocation: getCachedLocation, prefetchResultLocations } = useLocationCache();

  // Loading states
  const [isPageReady, setIsPageReady] = createSignal(false);
  const [loadingStatus, setLoadingStatus] = createSignal('Loading...');

  function showPopup(data: PopupData, pos: { x: number; y: number }) {
    setPopupData(data);
    setPopupPos(pos);
  }

  function closePopup() {
    setPopupData(null);
    setPopupPos(null);
  }

  // Enforce performance limits when both datasets are loaded (handles page reload case)
  let hasEnforcedInitialLimits = false;
  createEffect(
    () => [sourcePoints(), secondaryPoints()] as const,
    ([listA, listB]) => {
      // Only run once when both lists are populated
      if (!hasEnforcedInitialLimits && listA.length > 0 && listB.length > 0) {
        hasEnforcedInitialLimits = true;
        enforcePerformanceLimits(deduplicatePoints(listA).length, deduplicatePoints(listB).length);
      }
    },
  );

  // Set clicked point when right-clicking on a point (for context menu)
  function handlePointRightClick(point: Point, listType: 'A' | 'B') {
    const isIgnored = listType === 'A' ? ignoredPointsA().has(getPointKey(point)) : ignoredPointsB().has(getPointKey(point));
    setClickedPoint({ coord: point, point, listType, isIgnored });
  }

  // Clear clicked point/midpoint/reflection when context menu closes
  function handleContextMenuClose() {
    setClickedPoint(null);
    setClickedMidpoint(null);
    setClickedReflection(null);
  }

  // Handle midpoint result click - find matching result
  function handleResultClick(point: Coordinate, _pos: { x: number; y: number }, index: number) {
    const currentResults = results();
    const matchIndex = currentResults.findIndex((r) => Math.abs(r.midpoint.lat - point.lat) < 0.0001 && Math.abs(r.midpoint.lng - point.lng) < 0.0001);

    if (matchIndex >= 0) {
      setSelectedIndex(matchIndex);
      setSelectedMapResult(null);
    } else {
      const midpointsView = allMidpointsData();
      if (midpointsView && index < midpointsView.length) {
        for (let i = 0; i < midpointsView.length; i++) {
          const result = midpointsView.getResult(i);
          if (Math.abs(result.midpoint.lat - point.lat) < 0.0001 && Math.abs(result.midpoint.lng - point.lng) < 0.0001) {
            const t = target();
            setSelectedMapResult({
              ...result,
              distanceToTarget: t ? getDistance(result.midpoint, t) : undefined,
            });
            setSelectedIndex(-1);
            break;
          }
        }
      }
    }
  }

  // Handle midpoint result right-click
  function handleResultRightClick(point: Coordinate, _pos: { x: number; y: number }, _index: number) {
    const currentResults = results();
    const matchIndex = currentResults.findIndex((r) => Math.abs(r.midpoint.lat - point.lat) < 0.0001 && Math.abs(r.midpoint.lng - point.lng) < 0.0001);

    if (matchIndex >= 0) {
      setClickedMidpoint({
        coord: currentResults[matchIndex].midpoint,
        result: currentResults[matchIndex],
        rank: matchIndex,
      });
    } else {
      const midpointsView = allMidpointsData();
      if (midpointsView) {
        for (let i = 0; i < midpointsView.length; i++) {
          const result = midpointsView.getResult(i);
          if (Math.abs(result.midpoint.lat - point.lat) < 0.0001 && Math.abs(result.midpoint.lng - point.lng) < 0.0001) {
            const t = target();
            setClickedMidpoint({
              coord: result.midpoint,
              result: {
                ...result,
                distanceToTarget: t ? getDistance(result.midpoint, t) : undefined,
              },
              rank: -1,
            });
            break;
          }
        }
      }
    }
  }

  // Handle midpoint selection from context menu
  function handleSelectMidpoint(rank: number) {
    setSelectedIndex(rank);
  }

  function handleIgnorePoint(point: Point, listType: 'A' | 'B') {
    const key = getPointKey(point);
    if (listType === 'A') {
      setIgnoredPointsA((prev) => new Set([...prev, key]));
    } else {
      setIgnoredPointsB((prev) => new Set([...prev, key]));
    }
  }

  function handleUnignorePoint(point: Point, listType: 'A' | 'B') {
    const key = getPointKey(point);
    if (listType === 'A') {
      setIgnoredPointsA((prev) => {
        const next = new Set(prev);
        next.delete(key);
        return next;
      });
    } else {
      setIgnoredPointsB((prev) => {
        const next = new Set(prev);
        next.delete(key);
        return next;
      });
    }
  }

  function handleFilterByPoint(point: Point, listType: 'A' | 'B') {
    setFilterPoint({ point, listType });
    setSelectedIndex(0);
  }

  function clearFilter() {
    setFilterPoint(null);
  }

  // Precompute polygon inside-set once per polygon/dataset change (expensive)
  // Combine both lists so classification runs once, not twice
  const allRawPoints = createMemo(() => [...sourcePoints(), ...secondaryPoints()]);
  const polygonInsideSet = usePolygonInsideSet(allRawPoints);

  // Filtered points (excluding ignored + polygon filter)
  // The polygon filter uses the precomputed set — mode flips are free
  const activeSourcePoints = createMemo(() =>
    logMemo(
      'activeSourcePoints',
      () => {
        const all = sourcePoints();
        const ignored = ignoredPointsA();
        const filtered = all.filter((p) => !ignored.has(getPointKey(p)));
        return applyPolygonFilter(filtered, polygonInsideSet());
      },
      { total: sourcePoints().length, ignored: ignoredPointsA().size },
    ),
  );
  const activeSecondaryPoints = createMemo(() =>
    logMemo(
      'activeSecondaryPoints',
      () => {
        const all = secondaryPoints();
        const ignored = ignoredPointsB();
        const filtered = all.filter((p) => !ignored.has(getPointKey(p)));
        return applyPolygonFilter(filtered, polygonInsideSet());
      },
      { total: secondaryPoints().length, ignored: ignoredPointsB().size },
    ),
  );

  // Combined excluded sets: user-ignored + polygon-filtered (for map styling)
  // getPointKey is used consistently in midpoint for both ignore and polygon sets
  const excludedPointsA = createMemo(() => {
    const ignored = ignoredPointsA();
    const insideSet = polygonInsideSet();
    if (!polygonFilterActive() || !polygonFilterData() || insideSet.size === 0) return ignored;
    const combined = new Set(ignored);
    const mode = polygonFilterMode();
    for (const p of sourcePoints()) {
      const key = getPointKey(p);
      const isInside = insideSet.has(key);
      if (mode === 'inside' ? !isInside : isInside) combined.add(key);
    }
    return combined;
  });
  const excludedPointsB = createMemo(() => {
    const ignored = ignoredPointsB();
    const insideSet = polygonInsideSet();
    if (!polygonFilterActive() || !polygonFilterData() || insideSet.size === 0) return ignored;
    const combined = new Set(ignored);
    const mode = polygonFilterMode();
    for (const p of secondaryPoints()) {
      const key = getPointKey(p);
      const isInside = insideSet.has(key);
      if (mode === 'inside' ? !isInside : isInside) combined.add(key);
    }
    return combined;
  });

  // Point click handler
  function handleTargetClick(point: Coordinate, pos: { x: number; y: number }) {
    showPopup(
      {
        coordinate: point,
        title: 'Target',
        type: 'target',
      },
      pos,
    );
  }

  // Load saved targets and initialize WASM on mount
  async function start() {
    // Check for URL import state
    if (hasURLState(location.search)) {
      const state = decodeURLState(location.search);
      if (state) {
        setImportState(state);
        setImportOpen(true);
      }
    }

    const mountStart = performance.now();
    console.log('[TeamTPG] Mount starting...');

    const boundariesPromise = loadGeocoder();

    // Stage 1: Load basic UI state immediately
    loadTargets();

    await new Promise((r) => requestAnimationFrame(r));
    console.log(`[TeamTPG] UI painted in ${(performance.now() - mountStart).toFixed(0)}ms`);

    // Stage 2: Initialize WASM
    setLoadingStatus('Initializing calculations...');
    try {
      await initWasm();
      console.log(`[TeamTPG] WASM ready in ${(performance.now() - mountStart).toFixed(0)}ms`);
    } catch {
      console.warn('[TeamTPG] WASM not available, using JS fallback');
    }

    // Stage 3: Initialize GPU or Delusional WASM if selected
    if (computeBackend() === 'gpu') {
      setLoadingStatus('Initializing GPU...');
      try {
        await initGpu();
        console.log(`[TeamTPG] GPU ready in ${(performance.now() - mountStart).toFixed(0)}ms`);
      } catch {
        console.warn('[TeamTPG] GPU not available');
      }
    } else if (computeBackend() === 'delusional') {
      setLoadingStatus('Initializing indexed WASM...');
      try {
        await initDelusional();
        console.log(`[TeamTPG] Delusional WASM ready in ${(performance.now() - mountStart).toFixed(0)}ms`);
      } catch {
        console.warn('[TeamTPG] Delusional WASM not available');
      }
    }

    await boundariesPromise;
    console.log(`[TeamTPG] Boundaries ready in ${(performance.now() - mountStart).toFixed(0)}ms`);

    setLoadingStatus('');
    setIsPageReady(true);
    console.log(`[TeamTPG] Page ready in ${(performance.now() - mountStart).toFixed(0)}ms total`);
  }
  onSettled(() => {
    void start();
  });

  // Lazy-initialize indexed WASM when backend switches to it
  createEffect(
    () => computeBackend() === 'delusional' && !isDelusionalReady(),
    (wanted) => {
      if (wanted) initDelusional().catch(() => console.warn('[TeamTPG] Delusional WASM not available'));
    },
  );

  // Stats for results (declared before the computation: an effect's compute runs as the effect is made)
  const uniqueListA = createMemo(() => deduplicatePoints(activeSourcePoints()));
  const uniqueListB = createMemo(() => deduplicatePoints(activeSecondaryPoints()));

  const totalCombinations = createMemo(() => {
    return uniqueListA().length * uniqueListB().length;
  });

  // The suggestion's dismissal lasts until the combination count changes.
  const [backendSuggestionDismissed, setBackendSuggestionDismissed] = createSignal(() => {
    totalCombinations(); // track
    return false;
  });
  const showBackendSuggestion = createMemo(
    () => computeBackend() === 'wasm' && totalCombinations() > BACKEND_SUGGESTION_THRESHOLD && !backendSuggestionDismissed(),
  );

  // Debounced midpoint computation
  // What the debounced computation below last worked out, and nothing while the page isn't ready: read
  // off that in the flush it changes, so the effect that starts the computation writes nothing itself.
  const [allMidpointsData, setAllMidpointsData] = createSignal<MidpointDataView | null>((last = null) => (isPageReady() ? last : null));
  const [resultsData, setResultsData] = createSignal<CombinationResult[]>((last = []) => (!isPageReady() && last.length > 0 ? [] : last));
  let currentComputeVersion = 0;

  // Helper: compute min distance to any target for a midpoint
  function minDistToTargets(midpoint: Coordinate, targetCoords: Coordinate[]): { distance: number; matchedIndex: number } {
    let best = Infinity;
    let bestIdx = 0;
    for (let i = 0; i < targetCoords.length; i++) {
      const d = getDistance(midpoint, targetCoords[i]);
      if (d < best) {
        best = d;
        bestIdx = i;
      }
    }
    return { distance: best, matchedIndex: bestIdx };
  }

  // Helper: for multi-target WASM top-N, call per target with inflated limit, merge, dedup, re-sort
  function multiTargetTopN(
    dedupedA: Point[],
    dedupedB: Point[],
    targetCoords: Coordinate[],
    limit: number,
    minDist: number,
    findFn: (a: Point[], b: Point[], t: Coordinate, limit: number, minDist: number) => CombinationResult[],
  ): CombinationResult[] {
    const inflatedLimit = Math.min(limit * 2, dedupedA.length * dedupedB.length);
    const seen = new Set<string>();
    const merged: CombinationResult[] = [];

    for (let ti = 0; ti < targetCoords.length; ti++) {
      const perTargetResults = findFn(dedupedA, dedupedB, targetCoords[ti], inflatedLimit, minDist);
      for (const r of perTargetResults) {
        const key = `${r.pointA.lat},${r.pointA.lng}|${r.pointB.lat},${r.pointB.lng}`;
        if (!seen.has(key)) {
          seen.add(key);
          const { distance, matchedIndex } = minDistToTargets(r.midpoint, targetCoords);
          merged.push({ ...r, distanceToTarget: distance, matchedTargetIndex: matchedIndex });
        }
      }
    }

    merged.sort((a, b) => a.distanceToTarget! - b.distanceToTarget!);
    return merged.slice(0, limit);
  }

  createEffect(
    () => {
      const ready = isPageReady();
      const listA = activeSourcePoints();
      const listB = activeSecondaryPoints();
      const t = target();
      const targetCoords = allTargetCoords();
      const filter = filterPoint();
      const limit = midpointsLimit();
      const minDist = minDistanceKm();
      const backend = computeBackend();
      const delusionalReady = isDelusionalReady();
      const blocked = showBackendSuggestion();
      return { ready, listA, listB, t, targetCoords, filter, limit, minDist, backend, delusionalReady, blocked };
    },
    ({ ready, listA, listB, t, targetCoords, filter, limit, minDist, backend, delusionalReady, blocked }) => {
      detectExcessiveCalls('MidpointSingle:computeEffect', 10);

      if (!ready) return;

      const midpointsDebounceTimer = setTimeout(() => {
        const computeTimer = startTimer('COMPUTE', 'MidpointSingle:computeMidpoints');

        const dedupedA = deduplicatePoints(listA);
        const dedupedB = deduplicatePoints(listB);

        if (dedupedA.length === 0 || dedupedB.length === 0) {
          setAllMidpointsData(null);
          setResultsData([]);
          computeTimer.stop({ mode: 'empty', listA: dedupedA.length, listB: dedupedB.length });
          return;
        }

        if (blocked) {
          setAllMidpointsData(null);
          setResultsData([]);
          const combinations = dedupedA.length * dedupedB.length;
          computeTimer.stop({ mode: 'blocked_backend_suggestion', combinations });
          return;
        }

        const hasTarget = targetCoords.length > 0;
        const isMultiTarget = targetCoords.length > 1;
        const wasmReady = isWasmReady();
        const useGpu = backend === 'gpu' && isGpuReady();
        const combinations = dedupedA.length * dedupedB.length;
        const useTopN = limit > 0 && limit < combinations / 5;

        if (combinations > 10000) {
          console.log(
            `[MidpointSingle] Path decision: hasTarget=${hasTarget}, multiTarget=${isMultiTarget}, wasmReady=${wasmReady}, useGpu=${useGpu}, hasFilter=${!!filter}, limit=${limit}, combinations=${combinations}, useTopN=${useTopN}`,
          );
        }

        // Delusional WASM fast path
        const useDelusional = backend === 'delusional' && delusionalReady;
        if (hasTarget && useDelusional && !filter && useTopN) {
          const topResults = isMultiTarget
            ? multiTargetTopN(dedupedA, dedupedB, targetCoords, limit, minDist, delusionalFindTopMidpoints)
            : delusionalFindTopMidpoints(dedupedA, dedupedB, t!, limit, minDist);
          setResultsData(topResults);
          setAllMidpointsData(null);
          computeTimer.stop({ mode: 'delusional_top_n', combinations, results: topResults.length, limit });
          return;
        }

        // GPU fast path
        if (hasTarget && useGpu && !filter && useTopN) {
          const version = ++currentComputeVersion;
          if (isMultiTarget) {
            // For multi-target GPU, run per-target and merge
            Promise.all(targetCoords.map((tc) => gpuFindTopMidpoints(dedupedA, dedupedB, tc, Math.min(limit * 2, combinations), minDist)))
              .then((perTargetResults) => {
                if (version !== currentComputeVersion) return;
                const seen = new Set<string>();
                const merged: CombinationResult[] = [];
                for (const results of perTargetResults) {
                  for (const r of results) {
                    const key = `${r.pointA.lat},${r.pointA.lng}|${r.pointB.lat},${r.pointB.lng}`;
                    if (!seen.has(key)) {
                      seen.add(key);
                      const { distance, matchedIndex } = minDistToTargets(r.midpoint, targetCoords);
                      merged.push({ ...r, distanceToTarget: distance, matchedTargetIndex: matchedIndex });
                    }
                  }
                }
                merged.sort((a, b) => a.distanceToTarget! - b.distanceToTarget!);
                setResultsData(merged.slice(0, limit));
                setAllMidpointsData(null);
                computeTimer.stop({ mode: 'gpu_top_n_multi', combinations, results: merged.length, limit });
              })
              .catch((err) => {
                console.warn('[GPU] failed, falling back to WASM:', err);
                if (version === currentComputeVersion && wasmReady) {
                  const results = multiTargetTopN(dedupedA, dedupedB, targetCoords, limit, minDist, wasmFindTopMidpoints);
                  setResultsData(results);
                  setAllMidpointsData(null);
                  computeTimer.stop({ mode: 'gpu_fallback_wasm_multi', combinations, results: results.length, limit });
                }
              });
          } else {
            gpuFindTopMidpoints(dedupedA, dedupedB, t!, limit, minDist)
              .then((results) => {
                if (version === currentComputeVersion) {
                  setResultsData(results);
                  setAllMidpointsData(null);
                  computeTimer.stop({ mode: 'gpu_top_n', combinations, results: results.length, limit });
                }
              })
              .catch((err) => {
                console.warn('[GPU] failed, falling back to WASM:', err);
                if (version === currentComputeVersion && wasmReady) {
                  const fallbackResults = wasmFindTopMidpoints(dedupedA, dedupedB, t!, limit, minDist);
                  setResultsData(fallbackResults);
                  setAllMidpointsData(null);
                  computeTimer.stop({ mode: 'gpu_fallback_wasm', combinations, results: fallbackResults.length, limit });
                }
              });
          }
          return;
        }

        // WASM fast path: top N
        if (hasTarget && wasmReady && !filter && useTopN) {
          const topResults = isMultiTarget
            ? multiTargetTopN(dedupedA, dedupedB, targetCoords, limit, minDist, wasmFindTopMidpoints)
            : wasmFindTopMidpoints(dedupedA, dedupedB, t!, limit, minDist);
          setResultsData(topResults);
          setAllMidpointsData(null);
          computeTimer.stop({ mode: 'wasm_top_n', combinations, results: topResults.length, limit });
          return;
        }

        // Bulk path: compute all midpoints and sort by min distance to any target
        if (hasTarget && wasmReady && !filter) {
          const midpointsView = wasmComputeAllMidpointsFast(dedupedA, dedupedB);
          setAllMidpointsData(midpointsView);

          const computedResults: CombinationResult[] = [];
          for (let i = 0; i < midpointsView.length; i++) {
            const result = midpointsView.getResult(i);
            const { distance, matchedIndex } = minDistToTargets(result.midpoint, targetCoords);
            computedResults.push({
              ...result,
              distanceToTarget: distance,
              matchedTargetIndex: matchedIndex,
            });
          }
          computedResults.sort((a, b) => a.distanceToTarget! - b.distanceToTarget!);
          setResultsData(limit > 0 ? computedResults.slice(0, limit) : computedResults);
          computeTimer.stop({ mode: 'wasm_all', combinations, results: computedResults.length, limit });
          return;
        }

        // Filter path
        if (wasmReady && filter && hasTarget) {
          const midpointsView = wasmComputeAllMidpointsFast(dedupedA, dedupedB);
          setAllMidpointsData(midpointsView);

          const filterKey = getPointKey(filter.point);
          const computedResults: CombinationResult[] = [];

          // Collect every match before sorting — matches are bounded by the
          // opposite list's size, and truncating earlier would keep the first
          // N in combination order instead of the N closest to the target
          for (let i = 0; i < midpointsView.length; i++) {
            const result = midpointsView.getResult(i);
            const pointToMatch = filter.listType === 'A' ? result.pointA : result.pointB;
            if (getPointKey(pointToMatch) === filterKey) {
              const { distance, matchedIndex } = minDistToTargets(result.midpoint, targetCoords);
              computedResults.push({
                ...result,
                distanceToTarget: distance,
                matchedTargetIndex: matchedIndex,
              });
            }
          }

          computedResults.sort((a, b) => a.distanceToTarget! - b.distanceToTarget!);
          setResultsData(limit > 0 ? computedResults.slice(0, limit) : computedResults);
          computeTimer.stop({ mode: 'wasm_filtered', combinations: midpointsView.length, results: computedResults.length });
          return;
        }

        // No target
        if (!hasTarget) {
          setAllMidpointsData(null);
          setResultsData([]);
          computeTimer.stop({ mode: 'no_target' });
          return;
        }

        // JS fallback
        if (!wasmReady) {
          const results: CombinationResult[] = [];
          const seenCombinations = new Set<string>();

          for (const pointA of dedupedA) {
            for (const pointB of dedupedB) {
              const combKey = `${pointA.lat},${pointA.lng}|${pointB.lat},${pointB.lng}`;
              if (seenCombinations.has(combKey)) continue;
              seenCombinations.add(combKey);

              if (minDist > 0 && getDistance(pointA, pointB) < minDist) continue;

              const midpoint = getMidpoint(pointA, pointB);
              const distanceAB = getDistance(pointA, pointB);
              results.push({
                pointA,
                pointB,
                midpoint,
                distanceAB,
              });
            }
          }

          const jsView = {
            length: results.length,
            getResult: (i: number) => results[i],
            getMidpoint: (i: number) => results[i].midpoint,
            getAllMidpoints: () => results.map((r) => r.midpoint),
            map: <T,>(fn: (r: CombinationResult, i: number) => T) => results.map(fn),
            slice: (start: number, end?: number) => results.slice(start, end),
          } as MidpointDataView;
          setAllMidpointsData(jsView);

          if (hasTarget) {
            let computedResults = results
              .map((r) => {
                const { distance, matchedIndex } = minDistToTargets(r.midpoint, targetCoords);
                return { ...r, distanceToTarget: distance, matchedTargetIndex: matchedIndex };
              })
              .sort((a, b) => a.distanceToTarget! - b.distanceToTarget!);

            if (filter) {
              const filterKey = getPointKey(filter.point);
              computedResults = computedResults.filter((r) => {
                const pointToMatch = filter.listType === 'A' ? r.pointA : r.pointB;
                return getPointKey(pointToMatch) === filterKey;
              });
            }

            setResultsData(computedResults.slice(0, limit));
          } else {
            setResultsData([]);
          }

          computeTimer.stop({ mode: 'js_fallback', combinations: results.length, limit });
        }
      }, 50);
      return () => clearTimeout(midpointsDebounceTimer);
    },
  );

  const results = () => resultsData();

  // Batch load locations for results when they change
  createEffect(
    () => results(),
    (currentResults) => {
      if (currentResults.length === 0) return;
      prefetchResultLocations(currentResults, 20);
    },
  );

  const displayMidpointCoords = createMemo((): Coordinate[] => {
    // Results already respects the limit and filter
    return results().map((r) => r.midpoint);
  });

  // Results with full data for drawing arcs (used when showAllPaths is enabled)
  const displayMidpointResults = createMemo((): CombinationResult[] => {
    // Results already respects the limit and filter
    return results();
  });

  // Voronoi stays off on huge midpoint sets until the user confirms the slow-build warning
  const voronoiGate = useVoronoiGate({
    wanted: () => layers().showVoronoi,
    setWanted: (v) => updateLayer('showVoronoi', v),
    pointCount: createMemo(() => {
      const limit = layers().midpointsLimit;
      const total = displayMidpointCoords().length;
      return limit > 0 ? Math.min(limit, total) : total;
    }),
  });

  const selectedResult = createMemo(() => {
    const mapResult = selectedMapResult();
    if (mapResult) return mapResult;

    const idx = selectedIndex();
    if (idx < 0) return null;
    const currentResults = results();
    if (idx >= currentResults.length) return null;
    return currentResults[idx];
  });

  const selectedBounds = createMemo((): [Coordinate, Coordinate] | null => {
    const result = selectedResult();
    if (!result) return null;
    return [result.pointA, result.pointB];
  });

  // Reflections for ALL points
  interface ReflectionInfo {
    point: Coordinate;
    sourceList: 'A' | 'B';
    sourcePoint: Point;
    distanceFromSource: number;
    isGood: boolean;
  }

  const reflectionsFromA = createMemo((): ReflectionInfo[] => {
    const t = target();
    if (!t || !showReflections()) return [];

    const reflections: ReflectionInfo[] = [];
    for (const point of activeSourcePoints()) {
      const refl = calculateReflection(point, t);
      if (refl && refl.distance <= ANTIPODAL_THRESHOLD_KM) {
        reflections.push({
          point: { lat: refl.lat, lng: refl.lng },
          sourceList: 'A',
          sourcePoint: point,
          distanceFromSource: refl.distance * 2,
          isGood: true,
        });
      }
    }
    return reflections;
  });

  const reflectionsFromB = createMemo((): ReflectionInfo[] => {
    const t = target();
    if (!t || !showReflections()) return [];

    const reflections: ReflectionInfo[] = [];
    for (const point of activeSecondaryPoints()) {
      const refl = calculateReflection(point, t);
      if (refl && refl.distance <= ANTIPODAL_THRESHOLD_KM) {
        reflections.push({
          point: { lat: refl.lat, lng: refl.lng },
          sourceList: 'B',
          sourcePoint: point,
          distanceFromSource: refl.distance * 2,
          isGood: true,
        });
      }
    }
    return reflections;
  });

  // Contour threshold distance (shared by both A and B contours)
  const contourDist = createMemo((): number | null => {
    if (!layers().showContour) return null;
    const dist = layers().contourMode === 'auto' ? results()[0]?.distanceToTarget : layers().contourManualDist;
    if (!dist || dist <= 0) return null;
    return dist;
  });

  // Contour from List A sources — shows where B needs to place (colored as A-derived)
  const contourDataA = createMemo((): GeoJSON.FeatureCollection | null => {
    const dist = contourDist();
    if (dist === null) return null;
    const sources = activeSourcePoints();
    const t = target();
    if (sources.length === 0 || !t) return null;

    const fc = generateMergedContours(sources, t, [dist], 360);
    const color = mapTheme().colorADerived;
    for (const feat of fc.features) {
      if (feat.properties) feat.properties.color = color;
    }
    return fc;
  });

  // Contour from List B sources — shows where A needs to place (colored as B-derived)
  const contourDataB = createMemo((): GeoJSON.FeatureCollection | null => {
    const dist = contourDist();
    if (dist === null) return null;
    const sources = activeSecondaryPoints();
    const t = target();
    if (sources.length === 0 || !t) return null;

    const fc = generateMergedContours(sources, t, [dist], 360);
    const color = mapTheme().colorBDerived;
    for (const feat of fc.features) {
      if (feat.properties) feat.properties.color = color;
    }
    return fc;
  });

  function handleReflectionRightClick(refl: ReflectionInfo) {
    setClickedReflection({
      coord: refl.point,
      reflectionPoint: refl.point,
      sourcePoint: refl.sourcePoint,
      sourceList: refl.sourceList,
      distanceFromSource: refl.distanceFromSource,
      isGood: refl.isGood,
    });
  }

  // Distance simulation
  async function runDistanceSimulation() {
    const { runDistanceSimulation } = await import('@tpg-kit/geo');

    let midpointsView = allMidpointsData();

    if (!midpointsView) {
      const listA = activeSourcePoints();
      const listB = activeSecondaryPoints();
      const dedupedA = deduplicatePoints(listA);
      const dedupedB = deduplicatePoints(listB);

      if (dedupedA.length === 0 || dedupedB.length === 0) return;

      if (isWasmReady()) {
        midpointsView = wasmComputeAllMidpointsFast(dedupedA, dedupedB);
      } else {
        return;
      }
    }

    if (midpointsView.length === 0) return;

    setIsDistanceSimulating(true);
    setDistanceSimProgress(0);
    setDistanceSimResult(null);

    const coords = midpointsView.getAllMidpoints();
    const result = await runDistanceSimulation(coords, distanceSampleCount(), (progress) => setDistanceSimProgress(progress), true);

    setDistanceSimResult(result);
    setIsDistanceSimulating(false);
    setDistanceSimProgress(100);
  }

  function handleSetTarget(coord: Coordinate) {
    // Set on first target (from context menu)
    if (targets.length > 0) {
      setTargetCoord(targets[0].id, coord);
    }
  }

  function handleSourceData(points: Point[]) {
    setSourcePoints(points);
    // Enforce performance limits when data changes
    const listBSize = deduplicatePoints(secondaryPoints()).length;
    if (listBSize > 0) {
      enforcePerformanceLimits(deduplicatePoints(points).length, listBSize);
    }
  }

  function handleSecondaryData(points: Point[]) {
    setSecondaryPoints(points);
    // Enforce performance limits when data changes
    const listASize = deduplicatePoints(sourcePoints()).length;
    if (listASize > 0) {
      enforcePerformanceLimits(listASize, deduplicatePoints(points).length);
    }
  }

  function handleAddToListA(coord: Coordinate) {
    const newPoint: Point = {
      lat: coord.lat,
      lng: coord.lng,
      description: `Custom (${formatCoordinate(coord.lat, coord.lng, 4)})`,
    };
    setSourcePoints((prev) => [...prev, newPoint]);
  }

  function handleAddToListB(coord: Coordinate) {
    const newPoint: Point = {
      lat: coord.lat,
      lng: coord.lng,
      description: `Custom (${formatCoordinate(coord.lat, coord.lng, 4)})`,
    };
    setSecondaryPoints((prev) => [...prev, newPoint]);
  }

  function handleMapClick(coord: Coordinate) {
    // Check if we're picking a target coordinate
    const pickId = pickingTargetId();
    const pickField = pickingField();
    if (pickId && pickField) {
      if (pickField === 'coord') {
        setTargetCoord(pickId, coord);
      }
      setPickingTargetId(null);
      setPickingField(null);
      return;
    }
  }

  function handleAddPointSave(coord: Coordinate, description: string, listType?: 'A' | 'B') {
    const newPoint: Point = {
      lat: coord.lat,
      lng: coord.lng,
      description: description || undefined,
    };

    if (listType === 'A') {
      setSourcePoints((prev) => [...prev, newPoint]);
    } else {
      setSecondaryPoints((prev) => [...prev, newPoint]);
    }

    setManualAddOpen(false);
  }

  function handleAddPointCancel() {
    setManualAddOpen(false);
  }

  // Effective click mode for map cursor feedback (merges picking state)
  const effectiveClickMode = createMemo((): 'target' | 'pointA' | 'pointB' | null => {
    if (pickingTargetId()) return 'target';
    return clickMode();
  });

  const ignoredCount = createMemo(() => excludedPointsA().size + excludedPointsB().size);

  const duplicateCount = createMemo(() => {
    const dupA = activeSourcePoints().length - uniqueListA().length;
    const dupB = activeSecondaryPoints().length - uniqueListB().length;
    return dupA + dupB;
  });

  return (
    <div class="h-full flex">
      {/* Control Panel */}
      <CollapsibleSidebar storageKey="calculator">
        <div class="px-4 py-3 space-y-2">
          <ClassicNote scoring="midpoint" targets={midpointTargets} />
          {/* Loading indicator */}
          <Show when={!isPageReady() || loadingStatus()}>
            <Card title="Loading">
              <div class="flex items-center justify-center gap-3 py-4">
                <div class="w-5 h-5 border-2 border-accent-blue border-t-transparent rounded-full animate-spin" />
                <span class="text-sm text-text-muted">{loadingStatus() || 'Preparing calculations...'}</span>
              </div>
            </Card>
          </Show>

          {/* Single Mode */}
          <SingleMode
            pickingTargetId={pickingTargetId}
            pickingField={pickingField}
            onPickTarget={(id, field) => {
              setPickingTargetId(id);
              setPickingField(field);
              setClickMode(null);
            }}
            onCancelPick={() => {
              setPickingTargetId(null);
              setPickingField(null);
            }}
            target={target}
            sourcePoints={sourcePoints}
            secondaryPoints={secondaryPoints}
            onSourceData={handleSourceData}
            onSecondaryData={handleSecondaryData}
            listAName={listAName}
            listBName={listBName}
            updateListAName={updateListAName}
            updateListBName={updateListBName}
            uniqueListA={uniqueListA}
            uniqueListB={uniqueListB}
            totalCombinations={totalCombinations}
            duplicateCount={duplicateCount}
            ignoredCount={ignoredCount}
            results={results}
            filterPoint={filterPoint}
            clearFilter={clearFilter}
            selectedIndex={selectedIndex}
            setSelectedIndex={setSelectedIndex}
            getCachedLocation={getCachedLocation}
            reflectionsFromA={reflectionsFromA}
            reflectionsFromB={reflectionsFromB}
            showReflections={showReflections}
            activeSourcePoints={activeSourcePoints}
            activeSecondaryPoints={activeSecondaryPoints}
            isDistanceSimulating={isDistanceSimulating}
            distanceSimProgress={distanceSimProgress}
            distanceSampleCount={distanceSampleCount}
            setDistanceSampleCount={setDistanceSampleCount}
            distanceSimResult={distanceSimResult}
            runDistanceSimulation={runDistanceSimulation}
            midpointsLimit={midpointsLimit}
            minDistanceKm={minDistanceKm}
            updateLayer={updateLayer}
            isMultiTarget={allTargetCoords().length > 1}
          />
        </div>
      </CollapsibleSidebar>

      {/* Map */}
      <SingleMap
        onMapClick={handleMapClick}
        onSetTarget={handleSetTarget}
        onAddToListA={handleAddToListA}
        onAddToListB={handleAddToListB}
        onIgnorePoint={handleIgnorePoint}
        onUnignorePoint={handleUnignorePoint}
        onFilterByPoint={handleFilterByPoint}
        onSelectMidpoint={handleSelectMidpoint}
        onContextMenuClose={handleContextMenuClose}
        clickMode={effectiveClickMode}
        clickedPoint={clickedPoint()}
        clickedMidpoint={clickedMidpoint()}
        clickedReflection={clickedReflection()}
        selectedBounds={selectedBounds()}
        listAName={listAName()}
        listBName={listBName()}
        popupData={popupData()}
        popupPos={popupPos()}
        closePopup={closePopup}
        target={target}
        allTargets={allTargetCoords}
        handleTargetClick={handleTargetClick}
        handlePointRightClick={handlePointRightClick}
        handleResultClick={handleResultClick}
        handleResultRightClick={handleResultRightClick}
        handleReflectionRightClick={handleReflectionRightClick}
        sourcePoints={sourcePoints}
        secondaryPoints={secondaryPoints}
        ignoredPointsA={excludedPointsA}
        ignoredPointsB={excludedPointsB}
        displayMidpointCoords={displayMidpointCoords}
        voronoiGate={voronoiGate}
        displayMidpointResults={displayMidpointResults}
        selectedIndex={selectedIndex}
        setSelectedIndex={setSelectedIndex}
        selectedResult={selectedResult}
        reflectionsFromA={reflectionsFromA}
        reflectionsFromB={reflectionsFromB}
        layers={layers}
        updateLayer={updateLayer}
        contourDataA={contourDataA}
        contourDataB={contourDataB}
      />

      {/* Add Point Modal */}
      <AddPointModal
        coordinate={null}
        manualEntry={manualAddOpen()}
        onSave={handleAddPointSave}
        onCancel={handleAddPointCancel}
        showListSelection={true}
        listAName={listAName()}
        listBName={listBName()}
      />

      <VoronoiWarningModal gate={voronoiGate} />

      {/* Backend suggestion modal for large datasets */}
      <BackendSuggestionModal
        isOpen={showBackendSuggestion()}
        combinations={totalCombinations()}
        onSwitchDelusional={() => {
          setSettings({ computeBackend: 'delusional' });
          if (!isDelusionalReady()) {
            initDelusional().catch(() => console.warn('Delusional WASM not available'));
          }
        }}
        onSwitchGpu={
          isGpuAvailable()
            ? () => {
                setSettings({ computeBackend: 'gpu' });
                if (!isGpuReady()) {
                  initGpu().catch(() => console.warn('GPU not available'));
                }
              }
            : undefined
        }
        onDismiss={() => setBackendSuggestionDismissed(true)}
      />

      <ImportModal isOpen={importOpen()} state={importState()} onClose={() => setImportOpen(false)} onApply={handleImportApply} />
    </div>
  );
}

export default MidpointSingle;
