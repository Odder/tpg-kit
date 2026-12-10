import { createEffect, createMemo, createSignal, onSettled, Show, untrack } from 'solid-js';
import { useLocation } from '@solidjs/router';
import { usePageTitle } from '@tpg-kit/solid';
import { installedSite } from '@tpg-kit/shell';
import type { ClickedPoint, ClickedVoronoiCell } from '@tpg-kit/map';
import { TargetCard } from '@tpg-kit/widgets';
import { AddPointModal } from '@tpg-kit/widgets';
import { ImportModal } from '@tpg-kit/widgets';
import { CollapsibleSidebar } from '@tpg-kit/ui';
import { SingleMode, MultiMode, GroupMode, ClosestMap } from './closest/index';
import { useVoronoiGate } from '@tpg-kit/widgets';
import { VoronoiWarningModal } from '@tpg-kit/widgets';
import { getDistance, getDistanceToTarget, batchClosestDistances } from '@tpg-kit/geo';
import { startTimer, logBatch } from '@tpg-kit/base';
import { applyPolygonFilter, polygonFilterActive, polygonFilterMode, usePolygonInsideSet, polygonFilterData } from './stores/polygon-filter';
import { getPointKey } from '@tpg-kit/geo';
import { initWasm } from '@tpg-kit/geo-wasm';
import { loadGeocoder, geocoderReady } from '@tpg-kit/geocoder';
import { initPointProximity, isPointProximityReady } from '@tpg-kit/geo-wasm';
import { computeBackend, distanceFormat } from '@tpg-kit/shell/settings';
import { identifyLocationsBatch } from '@tpg-kit/import';
import { findPlayerByName, fetchPlayerData, fetchPlayers } from '@tpg-kit/shell/sources';
import {
  runClosestTPGSimulation,
  runClosestCoverageSimulation,
  runClosestDistanceSimulation,
  runClosestGauntletSimulation,
  type PointWithId,
} from '@tpg-kit/geo';
import type { TPGResult, CoverageResult, DistanceResult, GauntletResult } from '@tpg-kit/widgets';
import {
  mode,
  setMode,
  singlePlayerData,
  setSinglePlayerData,
  singleIgnoredPoints,
  players,
  groups,
  myGroupId,
  setMyGroupId,
  antipodeRadius,
  showAntipodeZone,
  getAntipode,
  loadPlayersFromStorage,
  loadGroupsFromStorage,
  loadAntipodeSettings,
  saveAntipodeSettings,
  addPointToDataset,
  ignorePoint,
  unignorePoint,
  isPointIgnored,
  setPlayers,
  savePlayersToStorage,
  addGroup,
  addMemberToGroup,
  updateMemberData,
  renameMember,
} from './stores/closest';
import { getColor } from '@tpg-kit/base';
import { runStrategy, cancelStrategy } from './closest/strategy-client';
import { getLandSeedPool } from '@tpg-kit/targets';
import type { StrategyAlgorithm, StrategyRecommendation, StrategyProgress, StrategyReportData } from '@tpg-kit/strategy';
import { closestTargets } from './stores/targets';
import { ClassicNote } from './analysis/ClassicNote';
import { missingPlayersNotice } from './analysis/link-import';

const {
  targets,
  targetMode,
  setTargetMode,
  circleRadius,
  setCircleRadius,
  validTargets,
  firstTargetCoord,
  addTarget,
  removeTarget,
  clearTargets,
  updateTargetInput,
  updateTargetLineEnd,
  setTargetCoord,
  setTargetLineEndCoord,
  bulkImportTargets,
  loadTargets,
  loadTargetModeSettings,
  saveTargetModeSettings,
} = closestTargets;
import { generateClosestContours } from '@tpg-kit/geo';
import { decodeURLState, hasURLState, urlTypeToTargetMode, urlTargetsToImportEntries, midToMyMapsUrl, type URLState } from '@tpg-kit/links';
import { loadFromMyMapsUrl } from './stores/kml-overlay';
import { loadPolygonFilterFromMyMaps, setPolygonFilterMode } from './stores/polygon-filter';
import type { Coordinate, Point, ClosestPointResult, PlayerLeaderboardResult, TargetMode } from '@tpg-kit/geo';
import type { GroupLeaderboardResult, MemberLeaderboardResult } from './types';

type GroupViewMode = 'best' | 'all' | 'grouped';

export function Closest() {
  const location = useLocation();

  usePageTitle(() => {
    const p = location.pathname;
    const sub = p.endsWith('/multi') ? 'Multi' : p.endsWith('/group') ? 'Group' : 'Single';
    return `Closest · ${sub}`;
  }, installedSite().name);

  // URL import state
  const [importState, setImportState] = createSignal<URLState | null>(null);
  const [importOpen, setImportOpen] = createSignal(false);
  // A user (resolved from an imported `pn=` deep link) for the single-mode data
  // source picker to load + display, so the control reflects the new selection.
  const [singleUserRequest, setSingleUserRequest] = createSignal<{ id: string; name: string } | null>(null);

  // Check for URL state on mount — opens the import confirmation modal.
  onSettled(() => {
    if (hasURLState(location.search)) {
      const state = decodeURLState(location.search);
      if (state) {
        setImportState(state);
        setImportOpen(true);
      }
    }
  });

  /**
   * Apply a roster of named point-sets to whichever Closest mode is active, so
   * imported players land in the right place everywhere the data loader lives.
   */
  function applyPlayers(list: { name: string; points: Point[] }[]) {
    if (list.length === 0) return;
    const cur = mode();
    if (cur === 'single') {
      setSinglePlayerData({
        source: 'user',
        name: list.length === 1 ? list[0].name : `${list.length} players`,
        points: list.flatMap((p) => p.points),
      });
    } else if (cur === 'group') {
      const group = addGroup();
      for (const p of list) {
        const member = addMemberToGroup(group.id);
        updateMemberData(group.id, member.id, { source: 'csv', name: p.name, points: p.points });
        renameMember(group.id, member.id, p.name);
      }
    } else {
      setPlayers(() =>
        list.map((p, i) => ({
          id: crypto.randomUUID(),
          name: p.name,
          color: getColor(i),
          data: { source: 'csv' as const, name: p.name, points: p.points },
        })),
      );
      queueMicrotask(() => savePlayersToStorage());
    }
  }

  // Names a `pn=` link carried that didn't load — said out loud, since a link
  // that silently drops its players reads as broken.
  const [namesNotice, setNamesNotice] = createSignal<string | null>(null);
  async function noticeMissing(missing: string[]) {
    if (missing.length === 0) return;
    const known = await fetchPlayers()
      .then((p) => p.length)
      .catch(() => 0);
    setNamesNotice(missingPlayersNotice(missing, known));
  }

  /** Resolve player names to their full datasets (tracker) and apply them. */
  async function applyPlayerNames(names: string[]) {
    // Single mode owns one dataset — route it through the data-source picker so
    // the control displays the player too (not just the map).
    if (mode() === 'single') {
      const match = await findPlayerByName(names[0]).catch(() => null);
      if (match) setSingleUserRequest({ id: match.discord_id, name: match.name || match.username });
      else void noticeMissing([names[0]]);
      return;
    }
    // Multi / group: resolve each player's points and apply to the roster.
    const resolved: { name: string; points: Point[] }[] = [];
    const missing: string[] = [];
    for (const name of names) {
      try {
        const match = await findPlayerByName(name);
        if (!match) {
          missing.push(name);
          continue;
        }
        const data = await fetchPlayerData(match.discord_id);
        if (data.points.length > 0) resolved.push({ name: data.name || name, points: data.points });
      } catch (e) {
        console.warn('[Import] Failed to load player by name:', name, e);
        missing.push(name);
      }
    }
    if (resolved.length) applyPlayers(resolved);
    void noticeMissing(missing);
  }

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
    if (state.players) {
      applyPlayers(state.players);
    }
    if (state.playerNames) {
      void applyPlayerNames(state.playerNames);
    }
    if (state.layers && 'voronoi' in state.layers) {
      voronoiGate.request(state.layers.voronoi);
    }
    if (state.view) {
      // Store for map to pick up on init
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
      setPolygonFilterMode(state.filter.mode === 'o' ? 'outside' : 'inside');
      loadPolygonFilterFromMyMaps(url).catch((e) => console.warn('[Import] Filter load failed:', e));
    }
    if (state.overlay) {
      const url = midToMyMapsUrl(state.overlay.mid);
      loadFromMyMapsUrl(url).catch((e) => console.warn('[Import] Overlay load failed:', e));
    }
  }

  // Click mode for setting target or adding points
  // Picking target: track which target ID and field
  const [pickingTargetId, setPickingTargetId] = createSignal<string | null>(null);
  const [pickingField, setPickingField] = createSignal<'coord' | 'lineEnd' | null>(null);
  // Manual "add point" entry modal (opened with the P key)
  const [manualAddOpen, setManualAddOpen] = createSignal(false);

  // Keyboard shortcuts for adding points
  onSettled(() => {
    function handleKeyDown(e: KeyboardEvent) {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      if (manualAddOpen()) return;

      if (e.key === 'Escape') {
        setPickingTargetId(null);
        setPickingField(null);
        return;
      }

      if ((e.key === 'p' || e.key === 'P') && mode() === 'single') {
        e.preventDefault();
        setManualAddOpen(true);
        return;
      }
    }

    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  });

  // Context menu state
  const [clickedPoint, setClickedPoint] = createSignal<ClickedPoint | null>(null);
  const [clickedVoronoiCell, setClickedVoronoiCell] = createSignal<ClickedVoronoiCell | null>(null);

  // Display options (persisted)
  const [showTarget, setShowTarget] = createSignal(
    (() => {
      try {
        return localStorage.getItem('closest_show_target') !== 'false';
      } catch {
        return true;
      }
    })(),
  );
  const [showPoints, setShowPoints] = createSignal(
    (() => {
      try {
        return localStorage.getItem('closest_show_points') !== 'false';
      } catch {
        return true;
      }
    })(),
  );
  const [showPaths, setShowPaths] = createSignal(
    (() => {
      try {
        return localStorage.getItem('closest_show_paths') !== 'false';
      } catch {
        return true;
      }
    })(),
  );
  const [showAllPaths, setShowAllPaths] = createSignal(
    (() => {
      try {
        return localStorage.getItem('closest_show_all_paths_v2') === 'true';
      } catch {
        return false;
      }
    })(),
  );
  const [showIgnoredPoints, setShowIgnoredPoints] = createSignal(
    (() => {
      try {
        return localStorage.getItem('closest_show_ignored_points') !== 'false';
      } catch {
        return true;
      }
    })(),
  );
  const [showVoronoi, setShowVoronoi] = createSignal(
    (() => {
      try {
        return localStorage.getItem('closest_show_voronoi') === 'true';
      } catch {
        return false;
      }
    })(),
  );
  const [voronoiOpacity, setVoronoiOpacity] = createSignal(
    (() => {
      try {
        const v = parseInt(localStorage.getItem('closest_voronoi_opacity') || '25', 10);
        return Number.isFinite(v) ? Math.min(Math.max(v, 5), 100) : 25;
      } catch {
        return 25;
      }
    })(),
  );

  // Voronoi stays off on huge datasets until the user confirms the slow-build warning
  const voronoiPointCount = createMemo(() => {
    if (mode() === 'single') return singlePlayerData()?.points.length ?? 0;
    if (mode() === 'group') {
      let sum = 0;
      for (const g of groups) {
        for (const m of g.members) {
          if (m.enabled) sum += m.data.points.length;
        }
      }
      return sum;
    }
    return players.reduce((sum, p) => sum + p.data.points.length, 0);
  });
  const voronoiGate = useVoronoiGate({
    wanted: showVoronoi,
    setWanted: setShowVoronoi,
    pointCount: voronoiPointCount,
  });
  const [showContour, setShowContour] = createSignal(
    (() => {
      try {
        return localStorage.getItem('closest_show_contour') === 'true';
      } catch {
        return false;
      }
    })(),
  );
  const [contourMode, setContourMode] = createSignal<'auto' | 'manual'>(
    (() => {
      try {
        return (localStorage.getItem('closest_contour_mode') as 'auto' | 'manual') || 'auto';
      } catch {
        return 'auto' as const;
      }
    })(),
  );
  const [contourManualDist, setContourManualDist] = createSignal(
    (() => {
      try {
        return parseInt(localStorage.getItem('closest_contour_manual_dist') || '500', 10);
      } catch {
        return 500;
      }
    })(),
  );

  // Group-mode leaderboard view filter (persisted)
  const [groupViewMode, setGroupViewMode] = createSignal<GroupViewMode>(
    (() => {
      try {
        const v = localStorage.getItem('closest_group_view');
        if (v === 'all' || v === 'grouped') return v;
        return 'best';
      } catch {
        return 'best';
      }
    })(),
  );

  // Persist display options
  createEffect(showTarget, (on) => {
    try {
      localStorage.setItem('closest_show_target', String(on));
    } catch {}
  });
  createEffect(showPoints, (on) => {
    try {
      localStorage.setItem('closest_show_points', String(on));
    } catch {}
  });
  createEffect(showPaths, (on) => {
    try {
      localStorage.setItem('closest_show_paths', String(on));
    } catch {}
  });
  createEffect(showAllPaths, (on) => {
    try {
      localStorage.setItem('closest_show_all_paths_v2', String(on));
    } catch {}
  });
  createEffect(showIgnoredPoints, (on) => {
    try {
      localStorage.setItem('closest_show_ignored_points', String(on));
    } catch {}
  });
  createEffect(showVoronoi, (on) => {
    try {
      localStorage.setItem('closest_show_voronoi', String(on));
    } catch {}
  });
  createEffect(voronoiOpacity, (on) => {
    try {
      localStorage.setItem('closest_voronoi_opacity', String(on));
    } catch {}
  });
  createEffect(showContour, (on) => {
    try {
      localStorage.setItem('closest_show_contour', String(on));
    } catch {}
  });
  createEffect(contourMode, (value) => {
    try {
      localStorage.setItem('closest_contour_mode', value);
    } catch {}
  });
  createEffect(contourManualDist, (on) => {
    try {
      localStorage.setItem('closest_contour_manual_dist', String(on));
    } catch {}
  });
  createEffect(groupViewMode, (value) => {
    try {
      localStorage.setItem('closest_group_view', value);
    } catch {}
  });

  // Selection state. It starts over when the group-mode view filter changes (different list index semantics)
  const [selectedIndex, setSelectedIndex] = createSignal<number | null>(() => {
    groupViewMode();
    return null;
  });

  // Track how many results are visible in the leaderboard (for path filtering)
  const [singleVisibleCount, setSingleVisibleCount] = createSignal(20);

  // Loading states
  const [isPageReady, setIsPageReady] = createSignal(false);
  const [loadingStatus, setLoadingStatus] = createSignal('Loading...');
  const [boundariesReady, setBoundariesReady] = createSignal(false);

  // Simulation state
  const [simulationType, setSimulationType] = createSignal<string>('tpg');
  const [isSimulating, setIsSimulating] = createSignal(false);
  const [simulationProgress, setSimulationProgress] = createSignal(0);
  const [simulationInputValue, setSimulationInputValue] = createSignal(100);
  const [tpgResults, setTpgResults] = createSignal<TPGResult[]>([]);
  const [coverageResults, setCoverageResults] = createSignal<CoverageResult[]>([]);
  const [distanceResults, setDistanceResults] = createSignal<DistanceResult[]>([]);
  const [gauntletResults, setGauntletResults] = createSignal<GauntletResult[]>([]);
  const [totalLandSamples, setTotalLandSamples] = createSignal(0);

  // Location cache for reverse geocoding
  const [locationCache, setLocationCache] = createSignal<Map<string, string>>(new Map());

  function getCoordKey(coord: Coordinate): string {
    return `${coord.lat.toFixed(4)},${coord.lng.toFixed(4)}`;
  }

  function getCachedLocation(coord: Coordinate): string | undefined {
    const key = getCoordKey(coord);
    return locationCache().get(key);
  }

  // Set mode based on route
  createEffect(
    () => location.pathname,
    (path) => {
      if (path === '/closest/multi') {
        setMode('multi');
      } else if (path === '/closest/group') {
        setMode('group');
      } else if (path === '/closest/single') {
        setMode('single');
      }
    },
  );

  // Build targets array for distance calculation
  const targetEntries = createMemo(() => {
    const valid = validTargets();
    return valid.map((t) => ({
      coord: t.coord,
      lineEnd: t.lineEnd,
    }));
  });

  const hasTargets = createMemo(() => validTargets().length > 0);
  const isMultiTarget = createMemo(() => validTargets().length > 1);

  // Precompute polygon inside-set once per polygon/dataset change
  const singlePlayerPoints = createMemo(() => singlePlayerData()?.points ?? []);
  const singleInsideSet = usePolygonInsideSet(singlePlayerPoints);

  // Combined excluded set: user-ignored + polygon-filtered points (for map styling)
  // Uses toFixed(6) keys to match the closest store's key format
  const singleExcludedPoints = createMemo(() => {
    const ignored = singleIgnoredPoints();
    const insideSet = singleInsideSet();
    const active = polygonFilterActive();
    const mode = polygonFilterMode();
    const polyData = polygonFilterData();

    // Start with user-ignored points
    if (!active || !polyData || insideSet.size === 0) return ignored;

    // Merge: user-ignored + polygon-excluded
    const combined = new Set(ignored);
    const pts = singlePlayerPoints();
    for (const p of pts) {
      const rawKey = getPointKey(p);
      const isInside = insideSet.has(rawKey);
      const excluded = mode === 'inside' ? !isInside : isInside;
      if (excluded) {
        combined.add(`${p.lat.toFixed(6)},${p.lng.toFixed(6)}`);
      }
    }
    return combined;
  });

  // Single mode results: all points from single player sorted by distance (excluding ignored)
  // When multi-target is active, expands to one row per (point, target) combination
  // Debounced to avoid redundant recomputations during bulk imports
  const [singleResults, setSingleResults] = createSignal<ClosestPointResult[]>([]);

  createEffect(
    () => {
      // Only the active mode computes its leaderboard — otherwise every mode's
      // heavy distance work runs on every page (e.g. group work bleeding into
      // closest/single). Tracked eagerly so switching modes recomputes.
      const currentMode = mode();
      // Track all reactive dependencies eagerly
      const entries = targetEntries();
      const playerData = singlePlayerData();
      const ignoredPoints = singleIgnoredPoints();
      const tMode = targetMode();
      const cr = circleRadius();
      const firstCoord = firstTargetCoord();
      const radius = antipodeRadius();
      // Track polygon filter changes (insideSet depends on polygon data + points,
      // mode/active are cheap boolean checks inside applyPolygonFilter)
      const insideSet = singleInsideSet();
      polygonFilterActive();
      polygonFilterMode();
      // Schedule debounced computation
      return { currentMode, entries, playerData, ignoredPoints, tMode, cr, firstCoord, radius, insideSet };
    },
    ({ currentMode, entries, playerData, ignoredPoints, tMode, cr, firstCoord, radius, insideSet }) => {
      const timeoutId = setTimeout(() => {
        if (currentMode !== 'single') return;
        if (entries.length === 0 || !playerData || playerData.points.length === 0) {
          setSingleResults([]);
          return;
        }

        const timer = startTimer('CLOSEST', 'singleResults');
        const antipode = firstCoord ? getAntipode(firstCoord) : null;
        const multiTarget = entries.length > 1;

        const activePoints = applyPolygonFilter(
          playerData.points.filter((point) => !ignoredPoints.has(`${point.lat.toFixed(6)},${point.lng.toFixed(6)}`)),
          insideSet,
        );

        const results: ClosestPointResult[] = [];

        if (multiTarget) {
          // Multi-target: expand to one row per (point, target)
          // Use batch per-target computation (WASM) instead of per-point JS loop
          for (let t = 0; t < entries.length; t++) {
            const singleEntry = [entries[t]];
            const batchResults = batchClosestDistances(activePoints, singleEntry, tMode, cr);
            for (let i = 0; i < activePoints.length; i++) {
              const point = activePoints[i];
              const distanceToAntipode = antipode ? getDistance(point, antipode) : Infinity;
              const isInAntipodeZone = antipode ? distanceToAntipode <= radius : false;
              results.push({
                point,
                distanceToTarget: batchResults[i].distance,
                distanceToAntipode,
                isInAntipodeZone,
                matchedTargetIndex: t,
              });
            }
          }
        } else {
          // Single/few targets: use batch WASM for all points at once
          const batchResults = batchClosestDistances(activePoints, entries, tMode, cr);
          for (let i = 0; i < activePoints.length; i++) {
            const point = activePoints[i];
            const { distance, matchedIndex } = batchResults[i];
            const distanceToAntipode = antipode ? getDistance(point, antipode) : Infinity;
            const isInAntipodeZone = antipode ? distanceToAntipode <= radius : false;
            results.push({
              point,
              distanceToTarget: distance,
              distanceToAntipode,
              isInAntipodeZone,
              matchedTargetIndex: matchedIndex,
            });
          }
        }

        results.sort((a, b) => {
          if (a.isInAntipodeZone && !b.isInAntipodeZone) return -1;
          if (!a.isInAntipodeZone && b.isInAntipodeZone) return 1;
          return a.distanceToTarget - b.distanceToTarget;
        });

        const elapsed = timer.stop({
          points: activePoints.length,
          targets: entries.length,
          rows: results.length,
          mode: tMode,
        });
        logBatch('singleResults', activePoints.length, elapsed, { targets: entries.length });

        setSingleResults(results);
      }, 50);
      return () => clearTimeout(timeoutId);
    },
  );

  // Valid players (have data loaded)
  const validPlayers = createMemo(() => players.filter((p) => p.data.points.length > 0));

  // Precompute polygon inside-set for all multi-player points combined
  const allMultiPlayerPoints = createMemo(() => {
    const pts: Point[] = [];
    for (const p of players) {
      if (p.data.points.length > 0) pts.push(...p.data.points);
    }
    return pts;
  });
  const multiInsideSet = usePolygonInsideSet(allMultiPlayerPoints);

  // Multi mode leaderboard: best point per player
  // Debounced to avoid redundant recomputations during bulk imports
  const [multiLeaderboard, setMultiLeaderboard] = createSignal<PlayerLeaderboardResult[]>([]);

  createEffect(
    () => {
      const currentMode = mode();
      // Track all reactive dependencies eagerly
      const entries = targetEntries();
      const vPlayers = validPlayers();
      const tMode = targetMode();
      const cr = circleRadius();
      const firstCoord = firstTargetCoord();
      const radius = antipodeRadius();
      // Track polygon filter changes
      const insideSet = multiInsideSet();
      polygonFilterActive();
      polygonFilterMode();
      // Schedule debounced computation
      return { currentMode, entries, vPlayers, tMode, cr, firstCoord, radius, insideSet };
    },
    ({ currentMode, entries, vPlayers, tMode, cr, firstCoord, radius, insideSet }) => {
      const timeoutId = setTimeout(() => {
        if (currentMode !== 'multi') return; // only the multi page needs this
        if (entries.length === 0 || vPlayers.length === 0) {
          setMultiLeaderboard([]);
          return;
        }

        const timer = startTimer('CLOSEST', 'multiLeaderboard');
        const antipode = firstCoord ? getAntipode(firstCoord) : null;
        let totalPoints = 0;

        const results: PlayerLeaderboardResult[] = [];

        for (const player of vPlayers) {
          const playerPoints = applyPolygonFilter(player.data.points, insideSet);
          if (playerPoints.length === 0) continue;
          totalPoints += playerPoints.length;

          // Batch compute distances for all points of this player
          const batchResults = batchClosestDistances(playerPoints, entries, tMode, cr);

          let bestPoint: Point | null = null;
          let bestDistance = Infinity;
          let bestDistanceToAntipode = Infinity;
          let bestIsInAntipode = false;
          let bestMatchedIndex = 0;

          for (let i = 0; i < playerPoints.length; i++) {
            const point = playerPoints[i];
            const { distance: distanceToTarget, matchedIndex } = batchResults[i];
            const distanceToAntipode = antipode ? getDistance(point, antipode) : Infinity;
            const isInAntipode = antipode ? distanceToAntipode <= radius : false;

            if (isInAntipode && !bestIsInAntipode) {
              bestPoint = point;
              bestDistance = distanceToTarget;
              bestDistanceToAntipode = distanceToAntipode;
              bestIsInAntipode = true;
              bestMatchedIndex = matchedIndex;
            } else if (isInAntipode === bestIsInAntipode && distanceToTarget < bestDistance) {
              bestPoint = point;
              bestDistance = distanceToTarget;
              bestDistanceToAntipode = distanceToAntipode;
              bestIsInAntipode = isInAntipode;
              bestMatchedIndex = matchedIndex;
            }
          }

          if (bestPoint) {
            results.push({
              player,
              closestPoint: bestPoint,
              distanceToTarget: bestDistance,
              distanceToAntipode: bestDistanceToAntipode,
              isInAntipodeZone: bestIsInAntipode,
              matchedTargetIndex: bestMatchedIndex,
            });
          }
        }

        results.sort((a, b) => {
          if (a.isInAntipodeZone && !b.isInAntipodeZone) return -1;
          if (!a.isInAntipodeZone && b.isInAntipodeZone) return 1;
          return a.distanceToTarget - b.distanceToTarget;
        });

        const elapsed = timer.stop({
          players: vPlayers.length,
          totalPoints,
          targets: entries.length,
          mode: tMode,
        });
        logBatch('multiLeaderboard', totalPoints, elapsed, {
          players: vPlayers.length,
          targets: entries.length,
        });

        setMultiLeaderboard(results);
      }, 50);
      return () => clearTimeout(timeoutId);
    },
  );

  // ========== Group Mode ==========

  // Groups with at least one enabled member with points (for counting / gating)
  const validGroups = createMemo(() => groups.filter((g) => g.members.some((m) => m.enabled && m.data.points.length > 0)));

  // Polygon filter applies to the union of all enabled member points across all groups
  const allGroupPoints = createMemo(() => {
    const pts: Point[] = [];
    for (const g of groups) {
      for (const m of g.members) {
        if (m.enabled && m.data.points.length > 0) pts.push(...m.data.points);
      }
    }
    return pts;
  });
  const groupInsideSet = usePolygonInsideSet(allGroupPoints);

  const [groupLeaderboard, setGroupLeaderboard] = createSignal<GroupLeaderboardResult[]>([]);
  const [allPlayersLeaderboard, setAllPlayersLeaderboard] = createSignal<MemberLeaderboardResult[]>([]);

  // Strategy recommender — runs in a Web Worker via the client wrapper.
  // See docs/group-mode-strategy.md (Tier 3 = sequential best-response fictitious play).
  const [strategyRecommendations, setStrategyRecommendations] = createSignal<StrategyRecommendation[]>([]);
  const [strategyReport, setStrategyReport] = createSignal<StrategyReportData | null>(null);
  const [strategyProgress, setStrategyProgress] = createSignal<StrategyProgress>({
    status: 'idle',
    step: 0,
    totalSteps: 0,
    converged: false,
    iterationsRun: 0,
  });
  // Land seed pool — loaded once on mount, used as the empirical future-seed
  // distribution. Null until loaded; the strategy effect bails until ready.
  const [landSeedPool, setLandSeedPool] = createSignal<Coordinate[] | null>(null);
  // Worker PRNG seed for the strategy. Defaults to 42 (so initial mounts and
  // input-driven re-runs are reproducible). Manual recomputes randomize it
  // so the user gets fresh future-sampling rolls.
  const [strategySamplingSeed, setStrategySamplingSeed] = createSignal(42);
  // Cap on fictitious-play iterations. User-configurable; persisted.
  const [strategyMaxIterations, setStrategyMaxIterationsSignal] = createSignal(
    (() => {
      try {
        const v = parseInt(localStorage.getItem('closest_strategy_max_iterations') || '10', 10);
        return Number.isFinite(v) && v >= 1 && v <= 50 ? v : 10;
      } catch {
        return 10;
      }
    })(),
  );
  const setStrategyMaxIterations = (n: number) => {
    const clamped = Math.max(1, Math.min(50, Math.round(n)));
    setStrategyMaxIterationsSignal(clamped);
    try {
      localStorage.setItem('closest_strategy_max_iterations', String(clamped));
    } catch {}
  };
  // Algorithm selector. "deep" = depth-4 nested FP + softmax-enumerated round 1.
  // "monteCarlo" = full-game playthrough simulation with greedy opponents.
  const [strategyAlgorithm, setStrategyAlgorithmSignal] = createSignal<StrategyAlgorithm>(
    (() => {
      try {
        const v = localStorage.getItem('closest_strategy_algorithm');
        return v === 'monteCarlo' ? 'monteCarlo' : 'deep';
      } catch {
        return 'deep';
      }
    })(),
  );
  const setStrategyAlgorithm = (a: StrategyAlgorithm) => {
    setStrategyAlgorithmSignal(a);
    try {
      localStorage.setItem('closest_strategy_algorithm', a);
    } catch {}
  };
  // Manual recompute trigger — bumps the seed and forces the effect to re-run.
  const recomputeStrategy = () => setStrategySamplingSeed(Math.floor(Math.random() * 1_000_000_000));

  createEffect(
    () => {
      // The strategy recommender is a group-mode feature. Track mode eagerly so it
      // stops recomputing (and bleeding the heavy per-member precompute into the
      // single/multi pages) the moment we leave group mode.
      const currentMode = mode();
      // Eager deps — these drive recomputation
      const myId = myGroupId();
      const allGroups = groups.map((g) => g);
      const entries = targetEntries();
      const tMode = targetMode();
      const cr = circleRadius();
      const seedPool = landSeedPool();
      const samplingSeed = strategySamplingSeed();
      const maxIterations = strategyMaxIterations();
      const algorithm = strategyAlgorithm();
      return { currentMode, myId, allGroups, entries, tMode, cr, seedPool, samplingSeed, maxIterations, algorithm };
    },
    ({ currentMode, myId, allGroups, entries, tMode, cr, seedPool, samplingSeed, maxIterations, algorithm }) => {
      const timeoutId = setTimeout(() => {
        // Bail conditions: not in group mode, no marked team, no target, no groups, or land pool not loaded
        if (currentMode !== 'group' || !myId || entries.length === 0 || allGroups.length === 0 || !seedPool) {
          cancelStrategy();
          setStrategyRecommendations([]);
          setStrategyReport(null);
          setStrategyProgress({
            status: 'idle',
            step: 0,
            totalSteps: 0,
            converged: false,
            iterationsRun: 0,
          });
          return;
        }

        const myGroup = allGroups.find((g) => g.id === myId);
        if (!myGroup || !myGroup.members.some((m) => m.enabled && m.data.points.length > 0)) {
          cancelStrategy();
          setStrategyRecommendations([]);
          setStrategyReport(null);
          setStrategyProgress({
            status: 'idle',
            step: 0,
            totalSteps: 0,
            converged: false,
            iterationsRun: 0,
          });
          return;
        }

        const entry = entries[0];
        runStrategy(
          {
            currentTarget: entry.coord,
            targetMode: tMode,
            circleRadius: cr,
            lineEnd: entry.lineEnd,
            myGroupId: myId,
            allGroups,
            seedPool,
            samplingSeed,
            maxIterations,
            algorithm,
          },
          {
            onProgress: (progress) => setStrategyProgress(progress),
            onResult: (recs, iterationsRun, converged, report) => {
              setStrategyRecommendations(recs);
              setStrategyReport(report);
              setStrategyProgress({
                status: 'done',
                step: iterationsRun,
                totalSteps: 0,
                converged,
                iterationsRun,
              });
            },
            onError: (error) => {
              setStrategyRecommendations([]);
              setStrategyReport(null);
              setStrategyProgress({
                status: 'error',
                step: 0,
                totalSteps: 0,
                converged: false,
                iterationsRun: 0,
                error,
              });
            },
          },
        );
      }, 80);
      return () => clearTimeout(timeoutId);
    },
  );

  // "Grouped per team" — same members as allPlayersLeaderboard, but re-sorted:
  // teams appear in the order of groupLeaderboard (best team first), and within
  // each team, members stay in the globally-sorted order (best member first).
  const groupedLeaderboard = createMemo((): MemberLeaderboardResult[] => {
    const all = allPlayersLeaderboard();
    const groupOrder = groupLeaderboard();
    if (all.length === 0 || groupOrder.length === 0) return [];

    // Bucket members by group id — preserves their pre-sorted order.
    const byGroup = new Map<string, MemberLeaderboardResult[]>();
    for (const r of all) {
      const list = byGroup.get(r.group.id);
      if (list) list.push(r);
      else byGroup.set(r.group.id, [r]);
    }

    const out: MemberLeaderboardResult[] = [];
    for (const g of groupOrder) {
      const members = byGroup.get(g.group.id);
      if (members) out.push(...members);
    }
    return out;
  });

  // Compare two scored results. Antipode zone wins; otherwise lower distance wins.
  function isBetterScore(a: { isInAntipodeZone: boolean; distanceToTarget: number }, b: { isInAntipodeZone: boolean; distanceToTarget: number }): boolean {
    if (a.isInAntipodeZone && !b.isInAntipodeZone) return true;
    if (!a.isInAntipodeZone && b.isInAntipodeZone) return false;
    return a.distanceToTarget < b.distanceToTarget;
  }

  createEffect(
    () => {
      const currentMode = mode();
      // Eager dependency tracking
      const entries = targetEntries();
      const allGroups = groups.map((g) => g); // copy triggers store read
      const tMode = targetMode();
      const cr = circleRadius();
      const firstCoord = firstTargetCoord();
      const radius = antipodeRadius();
      const insideSet = groupInsideSet();
      polygonFilterActive();
      polygonFilterMode();
      return { currentMode, entries, allGroups, tMode, cr, firstCoord, radius, insideSet };
    },
    ({ currentMode, entries, allGroups, tMode, cr, firstCoord, radius, insideSet }) => {
      const timeoutId = setTimeout(() => {
        if (currentMode !== 'group') return; // only the group page needs this
        if (allGroups.length === 0) {
          setGroupLeaderboard([]);
          setAllPlayersLeaderboard([]);
          return;
        }

        // Even with no targets, still surface the groups so the UI shows them (sorted empty last).
        if (entries.length === 0) {
          const empty: GroupLeaderboardResult[] = allGroups.map((g) => ({
            group: g,
            bestMember: null,
            closestPoint: null,
            distanceToTarget: Infinity,
            distanceToAntipode: Infinity,
            isInAntipodeZone: false,
          }));
          setGroupLeaderboard(empty);
          setAllPlayersLeaderboard([]);
          return;
        }

        const timer = startTimer('CLOSEST', 'groupLeaderboard');
        const antipode = firstCoord ? getAntipode(firstCoord) : null;
        let totalPoints = 0;

        // Pass 1: compute best per enabled member (flat list).
        const memberResults: MemberLeaderboardResult[] = [];
        const bestByGroupId = new Map<string, MemberLeaderboardResult>();

        for (const group of allGroups) {
          for (const member of group.members) {
            if (!member.enabled || member.data.points.length === 0) continue;

            const memberPoints = applyPolygonFilter(member.data.points, insideSet);
            if (memberPoints.length === 0) continue;
            totalPoints += memberPoints.length;

            const batchResults = batchClosestDistances(memberPoints, entries, tMode, cr);

            let bestForMember: MemberLeaderboardResult | null = null;

            for (let i = 0; i < memberPoints.length; i++) {
              const point = memberPoints[i];
              const { distance: distanceToTarget, matchedIndex } = batchResults[i];
              const distanceToAntipode = antipode ? getDistance(point, antipode) : Infinity;
              const isInAntipodeZone = antipode ? distanceToAntipode <= radius : false;

              const candidate: MemberLeaderboardResult = {
                group,
                member,
                closestPoint: point,
                distanceToTarget,
                distanceToAntipode,
                isInAntipodeZone,
                matchedTargetIndex: matchedIndex,
              };

              if (!bestForMember || isBetterScore(candidate, bestForMember)) {
                bestForMember = candidate;
              }
            }

            if (bestForMember) {
              memberResults.push(bestForMember);
              const currentGroupBest = bestByGroupId.get(group.id);
              if (!currentGroupBest || isBetterScore(bestForMember, currentGroupBest)) {
                bestByGroupId.set(group.id, bestForMember);
              }
            }
          }
        }

        // Pass 2: sort the flat per-member list globally (antipode-priority then distance).
        memberResults.sort((a, b) => {
          if (a.isInAntipodeZone && !b.isInAntipodeZone) return -1;
          if (!a.isInAntipodeZone && b.isInAntipodeZone) return 1;
          return a.distanceToTarget - b.distanceToTarget;
        });

        // Pass 3: build per-group leaderboard including empty groups.
        const groupResults: GroupLeaderboardResult[] = allGroups.map((group) => {
          const best = bestByGroupId.get(group.id);
          if (best) {
            return {
              group,
              bestMember: best.member,
              closestPoint: best.closestPoint,
              distanceToTarget: best.distanceToTarget,
              distanceToAntipode: best.distanceToAntipode,
              isInAntipodeZone: best.isInAntipodeZone,
              matchedTargetIndex: best.matchedTargetIndex,
            };
          }
          return {
            group,
            bestMember: null,
            closestPoint: null,
            distanceToTarget: Infinity,
            distanceToAntipode: Infinity,
            isInAntipodeZone: false,
          };
        });

        // Sort: antipode priority → distance ascending → empty groups sink to the bottom
        groupResults.sort((a, b) => {
          const aEmpty = a.closestPoint === null;
          const bEmpty = b.closestPoint === null;
          if (aEmpty && !bEmpty) return 1;
          if (!aEmpty && bEmpty) return -1;
          if (a.isInAntipodeZone && !b.isInAntipodeZone) return -1;
          if (!a.isInAntipodeZone && b.isInAntipodeZone) return 1;
          return a.distanceToTarget - b.distanceToTarget;
        });

        const elapsed = timer.stop({
          groups: allGroups.length,
          members: memberResults.length,
          totalPoints,
          targets: entries.length,
          mode: tMode,
        });
        logBatch('groupLeaderboard', totalPoints, elapsed, {
          groups: allGroups.length,
          members: memberResults.length,
          targets: entries.length,
        });

        setGroupLeaderboard(groupResults);
        setAllPlayersLeaderboard(memberResults);
      }, 50);
      return () => clearTimeout(timeoutId);
    },
  );

  // Contour distance: auto from best result or manual
  const contourDist = createMemo(() => {
    if (contourMode() === 'manual') return contourManualDist();
    if (mode() === 'single') {
      const results = singleResults();
      return results.length > 0 ? results[0].distanceToTarget : 0;
    } else if (mode() === 'group') {
      // Contour always tracks the globally best result — identical in both view modes.
      const results = groupLeaderboard();
      const first = results.find((r) => r.closestPoint !== null);
      return first ? first.distanceToTarget : 0;
    } else {
      const results = multiLeaderboard();
      return results.length > 0 ? results[0].distanceToTarget : 0;
    }
  });

  // Contour GeoJSON data
  const contourData = createMemo(() => {
    const dist = contourDist();
    if (dist <= 0 || targetEntries().length === 0) return null;
    return generateClosestContours(targetEntries(), targetMode(), dist, circleRadius(), '#22c55e', distanceFormat());
  });

  // Batch load locations for visible leaderboard items only (not all 50k results).
  // Re-runs when visible count changes (user clicks "Show more") to fetch the next batch.
  // Waits for the country map so the labels don't all resolve at once later.
  createEffect(
    (): Coordinate[] => {
      if (!boundariesReady()) return [];
      const currentMode = mode();
      const visibleLimit = currentMode === 'single' ? singleVisibleCount() : Infinity;
      const results =
        currentMode === 'single'
          ? singleResults()
          : currentMode === 'group'
            ? groupViewMode() === 'all'
              ? allPlayersLeaderboard()
              : groupViewMode() === 'grouped'
                ? groupedLeaderboard()
                : groupLeaderboard()
            : multiLeaderboard();
      if (results.length === 0) return [];

      // The cache as it is, unfollowed: the lookup below writes it, and must not ask again for that.
      const cache = untrack(() => locationCache());
      const coordsToLookup: Coordinate[] = [];
      const limit = Math.min(results.length, visibleLimit);

      if (currentMode === 'single') {
        for (let i = 0; i < limit; i++) {
          const result = (results as ClosestPointResult[])[i];
          const key = getCoordKey(result.point);
          if (!cache.has(key)) {
            coordsToLookup.push(result.point);
          }
        }
      } else if (currentMode === 'group') {
        // Both GroupLeaderboardResult and MemberLeaderboardResult expose `closestPoint`,
        // but GroupLeaderboardResult can have null (empty group).
        for (let i = 0; i < limit; i++) {
          const result = (results as Array<GroupLeaderboardResult | MemberLeaderboardResult>)[i];
          if (!result.closestPoint) continue;
          const key = getCoordKey(result.closestPoint);
          if (!cache.has(key)) {
            coordsToLookup.push(result.closestPoint);
          }
        }
      } else {
        for (let i = 0; i < limit; i++) {
          const result = (results as PlayerLeaderboardResult[])[i];
          const key = getCoordKey(result.closestPoint);
          if (!cache.has(key)) {
            coordsToLookup.push(result.closestPoint);
          }
        }
      }

      // plain copies: the points are the stores', and the apply half must not read a store
      return coordsToLookup.map((c) => ({ lat: c.lat, lng: c.lng }));
    },
    (coordsToLookup) => {
      if (coordsToLookup.length === 0) return;

      identifyLocationsBatch(coordsToLookup).then((locationResults) => {
        setLocationCache((prev) => {
          const next = new Map(prev);
          for (const [key, info] of locationResults) {
            if (info) {
              next.set(key, info.formatted);
            }
          }
          return next;
        });
      });
    },
  );

  // Bounds to fly to when selecting a result
  // Uses the nearest point on the matched target (not the raw target coord)
  // so that line/circle targets fly to the closest point on the geometry
  const selectedBounds = createMemo((): [Coordinate, Coordinate] | null => {
    const idx = selectedIndex();
    if (idx === null || idx < 0) return null;

    const entries = targetEntries();
    if (entries.length === 0) return null;

    const tMode = targetMode();
    const cr = circleRadius();

    if (mode() === 'single') {
      const results = singleResults();
      if (idx >= results.length) return null;
      const result = results[idx];
      const targetIdx = result.matchedTargetIndex ?? 0;
      const entry = entries[targetIdx] ?? entries[0];
      const { nearestPoint } = getDistanceToTarget(result.point, entry.coord, tMode, entry.lineEnd, cr);
      return [result.point, nearestPoint];
    } else if (mode() === 'group') {
      const view = groupViewMode();
      const results: Array<GroupLeaderboardResult | MemberLeaderboardResult> =
        view === 'all' ? allPlayersLeaderboard() : view === 'grouped' ? groupedLeaderboard() : groupLeaderboard();
      if (idx >= results.length) return null;
      const result = results[idx];
      if (!result.closestPoint) return null;
      const targetIdx = result.matchedTargetIndex ?? 0;
      const entry = entries[targetIdx] ?? entries[0];
      const { nearestPoint } = getDistanceToTarget(result.closestPoint, entry.coord, tMode, entry.lineEnd, cr);
      return [result.closestPoint, nearestPoint];
    } else {
      const results = multiLeaderboard();
      if (idx >= results.length) return null;
      const result = results[idx];
      const targetIdx = result.matchedTargetIndex ?? 0;
      const entry = entries[targetIdx] ?? entries[0];
      const { nearestPoint } = getDistanceToTarget(result.closestPoint, entry.coord, tMode, entry.lineEnd, cr);
      return [result.closestPoint, nearestPoint];
    }
  });

  // Initialize on mount
  async function start() {
    const mountStart = performance.now();
    console.log('[Closest] Mount starting...');

    const boundariesPromise = loadGeocoder();

    // Load targets from store
    loadTargets();
    loadTargetModeSettings();

    // Load antipode settings
    loadAntipodeSettings();
    setSettingsRead(true);

    await new Promise((r) => requestAnimationFrame(r));
    console.log(`[Closest] UI painted in ${(performance.now() - mountStart).toFixed(0)}ms`);

    // Stage 2: Initialize WASM
    setLoadingStatus('Initializing calculations...');
    try {
      await initWasm();
      console.log(`[Closest] WASM ready in ${(performance.now() - mountStart).toFixed(0)}ms`);
    } catch {
      console.warn('[Closest] WASM not available, using JS fallback');
    }

    // Stage 2b: Initialize Delusional Point Proximity if selected
    if (computeBackend() === 'delusional') {
      setLoadingStatus('Initializing indexed WASM...');
      try {
        await initPointProximity();
        console.log(`[Closest] Delusional Point Proximity ready in ${(performance.now() - mountStart).toFixed(0)}ms`);
      } catch {
        console.warn('[Closest] Delusional Point Proximity not available');
      }
    }

    // Stage 3: Load player data
    setLoadingStatus('Loading players...');
    await new Promise((r) => setTimeout(r, 0));
    loadPlayersFromStorage();
    loadGroupsFromStorage();
    console.log(`[Closest] Players loaded in ${(performance.now() - mountStart).toFixed(0)}ms`);

    // Strategy seed pool — fire-and-forget. The strategy effect bails until the
    // pool is ready, then auto-recomputes once it lands.
    getLandSeedPool()
      .then((pool) => {
        setLandSeedPool(pool);
        console.log(`[Closest] Land seed pool ready (${pool.length} points) in ${(performance.now() - mountStart).toFixed(0)}ms`);
      })
      .catch((e) => console.warn('[Closest] Land seed pool failed:', e));

    await boundariesPromise;
    setBoundariesReady(geocoderReady.get());
    console.log(`[Closest] Boundaries ready in ${(performance.now() - mountStart).toFixed(0)}ms`);

    setLoadingStatus('');
    setIsPageReady(true);
    console.log(`[Closest] Page ready in ${(performance.now() - mountStart).toFixed(0)}ms total`);
  }
  onSettled(() => {
    void start();
  });

  // Lazy-initialize Delusional Point Proximity when backend switches to it
  createEffect(
    () => computeBackend() === 'delusional' && !isPointProximityReady(),
    (wanted) => {
      if (wanted) initPointProximity().catch(() => console.warn('[Closest] Delusional Point Proximity not available'));
    },
  );

  // The two effects below save what start() has read from storage, and every change after. They wait
  // for that read: an effect runs before onSettled does, and would save the defaults over what's stored.
  const [settingsRead, setSettingsRead] = createSignal(false);

  // Persist antipode settings when changed
  createEffect(
    () => (settingsRead() ? { radius: antipodeRadius(), showZone: showAntipodeZone() } : null),
    (settings) => {
      if (settings) saveAntipodeSettings(settings);
    },
  );

  // Persist target mode settings when changed
  createEffect(
    () => settingsRead() && [targetMode(), circleRadius()],
    (read) => {
      if (read) saveTargetModeSettings();
    },
  );

  function handleTargetModeChange(newMode: TargetMode) {
    setTargetMode(newMode);
  }

  function handleCircleRadiusChange(radius: number) {
    setCircleRadius(radius);
  }

  function handleMapClick(coord: Coordinate) {
    // Check if we're picking a target coordinate
    const pickId = pickingTargetId();
    const pickField = pickingField();
    if (pickId && pickField) {
      if (pickField === 'coord') {
        setTargetCoord(pickId, coord);
      } else {
        setTargetLineEndCoord(pickId, coord);
      }
      setPickingTargetId(null);
      setPickingField(null);
      return;
    }
  }

  function handleSetTarget(coord: Coordinate) {
    // Set on first target (from context menu)
    if (targets.length > 0) {
      setTargetCoord(targets[0].id, coord);
    }
  }

  function handleAddPointSave(coord: Coordinate, description: string) {
    addPointToDataset(coord, description || undefined);
    setManualAddOpen(false);
  }

  function handleAddPointCancel() {
    setManualAddOpen(false);
  }

  function handlePointRightClick(point: Point, entityId?: string) {
    // Multi mode: entityId is a player id
    const player = entityId ? players.find((p) => p.id === entityId) : null;
    if (player) {
      // Rank = this player's place in the (distance-sorted) leaderboard.
      const place = multiLeaderboard().findIndex((r) => r.player.id === player.id) + 1;
      setClickedPoint({
        coord: point,
        point,
        listType: 'A',
        isIgnored: isPointIgnored(point),
        customName: player.name,
        customColor: player.color,
        rank: place > 0 ? place : undefined,
      });
      return;
    }

    // Group mode: entityId is a group id. Find which enabled member owns this point
    // (try reference equality first, fall back to coordinate match).
    const group = entityId ? groups.find((g) => g.id === entityId) : null;
    if (group) {
      let owningMember = null;
      for (const member of group.members) {
        if (!member.enabled) continue;
        if (member.data.points.some((p) => p === point)) {
          owningMember = member;
          break;
        }
      }
      if (!owningMember) {
        for (const member of group.members) {
          if (!member.enabled) continue;
          if (member.data.points.some((p) => p.lat === point.lat && p.lng === point.lng)) {
            owningMember = member;
            break;
          }
        }
      }
      setClickedPoint({
        coord: point,
        point,
        listType: 'A',
        isIgnored: isPointIgnored(point),
        customName: owningMember ? `${owningMember.name} · ${group.name}` : group.name,
        customColor: group.color,
      });
      return;
    }

    // Single mode or unknown entity
    setClickedPoint({
      coord: point,
      point,
      listType: 'A',
      isIgnored: isPointIgnored(point),
    });
  }

  function handleContextMenuClose() {
    setClickedPoint(null);
    setClickedVoronoiCell(null);
  }

  function handleVoronoiCellRightClick(cell: ClickedVoronoiCell) {
    setClickedPoint(null);
    setClickedVoronoiCell(cell);
  }

  function handleAddToDataset(coord: Coordinate) {
    addPointToDataset(coord);
  }

  function handleIgnorePoint(point: Point) {
    ignorePoint(point);
    setClickedPoint(null);
  }

  function handleUnignorePoint(point: Point) {
    unignorePoint(point);
    setClickedPoint(null);
  }

  function handleSinglePlayerData(points: Point[], source: 'user' | 'csv' | 'community', name: string, discordId?: string) {
    setSinglePlayerData({
      source,
      name,
      discordId,
      points,
    });
  }

  // Click mode for map cursor feedback
  const effectiveClickMode = createMemo(() => {
    if (pickingTargetId()) return 'target' as const;
    return null;
  });

  // Run simulation based on current type
  async function runSimulation() {
    const valid = validPlayers();
    if (valid.length < 2) return;

    setIsSimulating(true);
    setSimulationProgress(0);

    setTpgResults([]);
    setCoverageResults([]);
    setDistanceResults([]);
    setGauntletResults([]);
    setTotalLandSamples(0);

    try {
      const simType = simulationType();
      const inputVal = simulationInputValue();

      if (simType === 'tpg') {
        const pointsByPlayer = new Map<string, Coordinate[]>();
        for (const player of valid) {
          pointsByPlayer.set(player.id, player.data.points);
        }

        const { results } = await runClosestTPGSimulation(pointsByPlayer, inputVal, setSimulationProgress);

        const tpgRes: TPGResult[] = results.map((r) => {
          const player = valid.find((p) => p.id === r.teamId);
          return {
            participant: {
              id: r.teamId,
              name: player?.name ?? r.teamId,
              color: player?.color ?? '#888',
            },
            configurationsPlayed: r.configurationsPlayed,
            avgPosition: r.avgPosition,
            avgPoints: r.avgPoints,
            winRate: r.winRate,
            podiumRate: r.podiumRate,
            positionDistribution: r.positionDistribution,
          };
        });
        setTpgResults(tpgRes);
      } else if (simType === 'coverage') {
        const allPoints: PointWithId[] = [];
        for (const player of valid) {
          for (const point of player.data.points) {
            allPoints.push({ lat: point.lat, lng: point.lng, id: player.id });
          }
        }

        const { results, totalLandSamples: landSamples } = await runClosestCoverageSimulation(allPoints, inputVal, setSimulationProgress);

        const covRes: CoverageResult[] = results.map((r) => {
          const player = valid.find((p) => p.id === r.id);
          return {
            participant: {
              id: r.id,
              name: player?.name ?? r.id,
              color: player?.color ?? '#888',
            },
            totalWins: r.totalWins,
            landWins: r.landWins,
            totalPercent: r.totalPercent,
            landPercent: r.landPercent,
          };
        });
        setCoverageResults(covRes);
        setTotalLandSamples(landSamples);
      } else if (simType === 'distance') {
        const pointsByPlayer = new Map<string, Coordinate[]>();
        for (const player of valid) {
          pointsByPlayer.set(player.id, player.data.points);
        }

        const { results, landSamples } = await runClosestDistanceSimulation(pointsByPlayer, inputVal, setSimulationProgress);

        const distRes: DistanceResult[] = results.map((r) => {
          const player = valid.find((p) => p.id === r.id);
          return {
            participant: {
              id: r.id,
              name: player?.name ?? r.id,
              color: player?.color ?? '#888',
            },
            avgDistance: r.avgDistance,
            avgLandDistance: r.avgLandDistance,
          };
        });
        setDistanceResults(distRes);
        setTotalLandSamples(landSamples);
      } else if (simType === 'gauntlet') {
        const pointsByPlayer = new Map<string, Coordinate[]>();
        for (const player of valid) {
          pointsByPlayer.set(player.id, player.data.points);
        }

        const { results } = await runClosestGauntletSimulation(pointsByPlayer, inputVal, setSimulationProgress);

        const gauntRes: GauntletResult[] = results.map((r) => {
          const player = valid.find((p) => p.id === r.id);
          return {
            participant: {
              id: r.id,
              name: player?.name ?? r.id,
              color: player?.color ?? '#888',
            },
            gauntletsPlayed: r.gauntletsPlayed,
            avgRank: r.avgRank,
            winRate: r.winRate,
            avgRoundsLasted: r.avgRoundsLasted,
            rankDistribution: r.rankDistribution,
          };
        });
        setGauntletResults(gauntRes);
      }
    } catch (error) {
      console.error('[Closest] Simulation error:', error);
    } finally {
      setIsSimulating(false);
      setSimulationProgress(100);
    }
  }

  return (
    <div class="h-full flex">
      {/* Control Panel */}
      <CollapsibleSidebar storageKey="closest">
        <div class="px-4 py-3 space-y-2">
          <ClassicNote scoring="closest" targets={closestTargets} />
          <Show when={namesNotice()}>
            {(msg) => (
              <div class="flex items-start gap-2 px-3 py-2 rounded-lg border border-accent-orange/30 bg-accent-orange/10 text-xs text-text-secondary">
                <span class="flex-1 min-w-0">{msg()}</span>
                <button
                  type="button"
                  class="p-1 -mr-1 -mt-0.5 rounded text-text-muted hover:text-text-primary hover:bg-white/10 transition-colors shrink-0"
                  title="Dismiss"
                  onClick={() => setNamesNotice(null)}
                >
                  <svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 18L18 6M6 6l12 12" />
                  </svg>
                </button>
              </div>
            )}
          </Show>
          {/* Target Input — round import lives in its smart-input dropdown */}
          <TargetCard
            targets={targets}
            onUpdateTarget={updateTargetInput}
            onUpdateTargetLineEnd={updateTargetLineEnd}
            onAddTarget={addTarget}
            onRemoveTarget={removeTarget}
            onClearAll={clearTargets}
            activePickTargetId={pickingTargetId()}
            activePickField={pickingField()}
            onPickTarget={(id, field) => {
              setPickingTargetId(id);
              setPickingField(field);
            }}
            onCancelPick={() => {
              setPickingTargetId(null);
              setPickingField(null);
            }}
            storageKey="closest_target"
            showModeSelector
            targetMode={targetMode}
            onTargetModeChange={handleTargetModeChange}
            circleRadius={circleRadius}
            onBulkImport={bulkImportTargets}
            onCircleRadiusChange={handleCircleRadiusChange}
            enableRoundImport
            provenance={closestTargets.provenance}
            onProvenanceChange={closestTargets.setProvenance}
          />

          {/* Single Mode */}
          <Show when={mode() === 'single'}>
            <SingleMode
              player={singlePlayerData}
              onPlayerData={handleSinglePlayerData}
              target={firstTargetCoord}
              results={singleResults}
              selectedIndex={selectedIndex}
              setSelectedIndex={setSelectedIndex}
              getCachedLocation={getCachedLocation}
              isPageReady={isPageReady}
              loadingStatus={loadingStatus}
              isMultiTarget={isMultiTarget()}
              onVisibleCountChange={setSingleVisibleCount}
              userRequest={singleUserRequest()}
              onUserRequestConsumed={() => setSingleUserRequest(null)}
            />
          </Show>

          {/* Multi Mode */}
          <Show when={mode() === 'multi'}>
            <MultiMode
              leaderboard={multiLeaderboard}
              selectedIndex={selectedIndex}
              setSelectedIndex={setSelectedIndex}
              getCachedLocation={getCachedLocation}
              hasTarget={hasTargets()}
              isPageReady={isPageReady}
              loadingStatus={loadingStatus}
              validPlayersCount={validPlayers().length}
              isMultiTarget={isMultiTarget()}
              // Simulation props
              simulationType={simulationType}
              setSimulationType={setSimulationType}
              isSimulating={isSimulating}
              simulationProgress={simulationProgress}
              runSimulation={runSimulation}
              simulationInputValue={simulationInputValue}
              setSimulationInputValue={setSimulationInputValue}
              tpgResults={tpgResults}
              coverageResults={coverageResults}
              distanceResults={distanceResults}
              gauntletResults={gauntletResults}
              totalLandSamples={totalLandSamples}
            />
          </Show>

          {/* Group Mode */}
          <Show when={mode() === 'group'}>
            <GroupMode
              leaderboard={groupLeaderboard}
              allPlayersLeaderboard={allPlayersLeaderboard}
              groupedLeaderboard={groupedLeaderboard}
              strategyRecommendations={strategyRecommendations}
              strategyReport={strategyReport}
              strategyProgress={strategyProgress}
              strategyMaxIterations={strategyMaxIterations}
              strategyAlgorithm={strategyAlgorithm}
              setStrategyAlgorithm={setStrategyAlgorithm}
              setStrategyMaxIterations={setStrategyMaxIterations}
              onRecomputeStrategy={recomputeStrategy}
              myGroupId={myGroupId}
              setMyGroupId={setMyGroupId}
              viewMode={groupViewMode}
              setViewMode={setGroupViewMode}
              selectedIndex={selectedIndex}
              setSelectedIndex={setSelectedIndex}
              getCachedLocation={getCachedLocation}
              hasTarget={hasTargets()}
              isPageReady={isPageReady}
              loadingStatus={loadingStatus}
              validGroupsCount={validGroups().length}
              isMultiTarget={isMultiTarget()}
            />
          </Show>
        </div>
      </CollapsibleSidebar>

      {/* Map */}
      <ClosestMap
        mode={mode}
        validTargets={validTargets}
        targetCalcEntries={targetEntries}
        targetMode={targetMode}
        circleRadius={circleRadius}
        singlePlayer={singlePlayerData}
        singleResults={singleResults}
        players={validPlayers}
        validPlayers={validPlayers}
        leaderboard={multiLeaderboard}
        groups={() => groups}
        groupLeaderboard={groupLeaderboard}
        allPlayersLeaderboard={allPlayersLeaderboard}
        groupedLeaderboard={groupedLeaderboard}
        groupViewMode={groupViewMode}
        antipodeRadius={antipodeRadius}
        showAntipodeZone={showAntipodeZone}
        selectedIndex={selectedIndex}
        setSelectedIndex={setSelectedIndex}
        showTarget={showTarget}
        setShowTarget={setShowTarget}
        showPoints={showPoints}
        setShowPoints={setShowPoints}
        showPaths={showPaths}
        setShowPaths={setShowPaths}
        showAllPaths={showAllPaths}
        setShowAllPaths={setShowAllPaths}
        showIgnoredPoints={showIgnoredPoints}
        setShowIgnoredPoints={setShowIgnoredPoints}
        singleIgnoredPoints={singleExcludedPoints}
        singleVisibleCount={singleVisibleCount}
        showVoronoi={voronoiGate.active}
        setShowVoronoi={voronoiGate.request}
        voronoiOpacity={voronoiOpacity}
        setVoronoiOpacity={setVoronoiOpacity}
        clickMode={effectiveClickMode}
        onMapClick={handleMapClick}
        onSetTarget={handleSetTarget}
        onContextMenuClose={handleContextMenuClose}
        onAddToDataset={handleAddToDataset}
        onIgnorePoint={handleIgnorePoint}
        onUnignorePoint={handleUnignorePoint}
        clickedPoint={clickedPoint()}
        clickedVoronoiCell={clickedVoronoiCell()}
        handleVoronoiCellRightClick={handleVoronoiCellRightClick}
        flyToBounds={selectedBounds()}
        handlePointRightClick={handlePointRightClick}
        showContour={showContour}
        setShowContour={setShowContour}
        contourData={contourData}
        contourMode={contourMode}
        setContourMode={setContourMode}
        contourManualDist={contourManualDist}
        setContourManualDist={setContourManualDist}
        contourDist={contourDist}
      />

      {/* Add Point Modal */}
      <AddPointModal coordinate={null} manualEntry={manualAddOpen()} onSave={handleAddPointSave} onCancel={handleAddPointCancel} showListSelection={false} />

      <ImportModal isOpen={importOpen()} state={importState()} onClose={() => setImportOpen(false)} onApply={handleImportApply} />

      <VoronoiWarningModal gate={voronoiGate} />
    </div>
  );
}

export default Closest;
