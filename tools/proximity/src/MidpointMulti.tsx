import { createEffect, createMemo, createSignal, onSettled, untrack } from 'solid-js';
import { useLocation } from '@solidjs/router';
import { usePageTitle } from '@tpg-kit/solid';
import { installedSite } from '@tpg-kit/shell';
import type { ClickedPoint, ClickedMidpoint, ClickedVoronoiCell } from '@tpg-kit/map';
import { ImportModal } from '@tpg-kit/widgets';
import { decodeURLState, hasURLState, urlTargetsToImportEntries, type URLState, type URLPlayer } from '@tpg-kit/links';
import { getColor } from '@tpg-kit/base';
import { TargetCard } from '@tpg-kit/widgets';
import { CollapsibleSidebar } from '@tpg-kit/ui';
import { VoronoiWarningModal } from '@tpg-kit/widgets';
import { useVoronoiGate } from '@tpg-kit/widgets';
import { CompareMode, MultiMap } from './midpoint/multi';
import { getMidpoint, findBestPair } from '@tpg-kit/geo';
import { initWasm } from '@tpg-kit/geo-wasm';
import { loadGeocoder } from '@tpg-kit/geocoder';
import { identifyLocationsBatch } from '@tpg-kit/import';
import {
  runCoverageSimulation as runCoverageSim,
  runDistanceSimulationPerTeam,
  runTPGSimulation,
  runGauntletSimulation,
  type MidpointWithId,
} from '@tpg-kit/geo';
import type { TPGResult, CoverageResult, DistanceResult, GauntletResult } from '@tpg-kit/widgets';
import { teams, loadTeamsFromStorage, setTeams, saveTeamsToStorage } from './stores/analysis';
import { applyPolygonFilter, polygonFilterActive, polygonFilterMode, usePolygonInsideSet } from './stores/polygon-filter';
import { midpointTargets } from './stores/targets';
import { ClassicNote } from './analysis/ClassicNote';

const {
  targets,
  validTargets,
  firstTargetCoord,
  addTarget: addTargetEntry,
  removeTarget: removeTargetEntry,
  clearTargets: clearTargetEntries,
  updateTargetInput,
  updateTargetLineEnd,
  setTargetCoord,
  bulkImportTargets,
  loadTargets,
} = midpointTargets;
import type { Coordinate, Team, Point, TeamLeaderboardResult } from '@tpg-kit/geo';

export function MidpointMulti() {
  usePageTitle('Midpoint · Multi', installedSite().name);
  const location = useLocation();
  // Target comes from shared store
  const target = firstTargetCoord;
  const allTargetCoords = createMemo(() => validTargets().map((t) => t.coord));

  // URL import state (shared-link confirmation modal).
  const [importState, setImportState] = createSignal<URLState | null>(null);
  const [importOpen, setImportOpen] = createSignal(false);

  function handleImportApply(state: URLState) {
    if (state.targets) bulkImportTargets(urlTargetsToImportEntries(state.targets));
    if (state.players) injectUrlTeams(state.players);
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
  }

  /** Pair URL players into teams (two consecutive players = one team). */
  function injectUrlTeams(list: URLPlayer[]) {
    const next: Team[] = [];
    for (let i = 0; i + 1 < list.length; i += 2) {
      const a = list[i],
        b = list[i + 1];
      next.push({
        id: crypto.randomUUID(),
        name: `${a.name} + ${b.name}`,
        color: getColor(next.length),
        playerA: { source: 'csv', name: a.name, points: a.points.map((c) => ({ lat: c.lat, lng: c.lng })) },
        playerB: { source: 'csv', name: b.name, points: b.points.map((c) => ({ lat: c.lat, lng: c.lng })) },
      });
    }
    if (next.length > 0) {
      setTeams(() => next);
      queueMicrotask(() => saveTeamsToStorage());
    }
  }

  // Target picking state
  const [pickingTargetId, setPickingTargetId] = createSignal<string | null>(null);
  const [pickingField, setPickingField] = createSignal<'coord' | 'lineEnd' | null>(null);

  // Leaderboard state
  const [selectedLeaderboardIndex, setSelectedLeaderboardIndex] = createSignal<number | null>(null);

  // Map display options (persisted)
  const [showTarget, setShowTarget] = createSignal(
    (() => {
      try {
        return localStorage.getItem('analysis_show_target') !== 'false';
      } catch {
        return true;
      }
    })(),
  );
  const [showPoints, setShowPoints] = createSignal(
    (() => {
      try {
        return localStorage.getItem('analysis_show_points') !== 'false';
      } catch {
        return true;
      }
    })(),
  );
  const [showPaths, setShowPaths] = createSignal(
    (() => {
      try {
        return localStorage.getItem('analysis_show_paths') !== 'false';
      } catch {
        return true;
      }
    })(),
  );
  const [showVoronoi, setShowVoronoi] = createSignal(
    (() => {
      try {
        return localStorage.getItem('analysis_show_voronoi') === 'true';
      } catch {
        return false;
      }
    })(),
  );
  const [voronoiOpacity, setVoronoiOpacity] = createSignal(
    (() => {
      try {
        const v = parseInt(localStorage.getItem('analysis_voronoi_opacity') || '25', 10);
        return Number.isFinite(v) ? Math.min(Math.max(v, 5), 100) : 25;
      } catch {
        return 25;
      }
    })(),
  );

  // Persist display options
  createEffect(showTarget, (on) => {
    try {
      localStorage.setItem('analysis_show_target', String(on));
    } catch {}
  });
  createEffect(showPoints, (on) => {
    try {
      localStorage.setItem('analysis_show_points', String(on));
    } catch {}
  });
  createEffect(showPaths, (on) => {
    try {
      localStorage.setItem('analysis_show_paths', String(on));
    } catch {}
  });
  createEffect(showVoronoi, (on) => {
    try {
      localStorage.setItem('analysis_show_voronoi', String(on));
    } catch {}
  });
  createEffect(voronoiOpacity, (on) => {
    try {
      localStorage.setItem('analysis_voronoi_opacity', String(on));
    } catch {}
  });

  // Voronoi stays off on huge datasets until the user confirms the slow-build warning
  const voronoiGate = useVoronoiGate({
    wanted: showVoronoi,
    setWanted: setShowVoronoi,
    pointCount: createMemo(() => teams.reduce((sum, t) => sum + t.playerA.points.length + t.playerB.points.length, 0)),
  });

  // Click mode for setting target
  const [clickMode, setClickMode] = createSignal<'target' | null>(null);

  // Clicked point for context menu (includes team info)
  const [clickedPoint, setClickedPoint] = createSignal<ClickedPoint | null>(null);
  const [clickedMidpoint, setClickedMidpoint] = createSignal<ClickedMidpoint | null>(null);
  const [clickedVoronoiCell, setClickedVoronoiCell] = createSignal<ClickedVoronoiCell | null>(null);
  const [clickedPointTeamName, setClickedPointTeamName] = createSignal<string>('');

  // Simulation state
  const [simulationType, setSimulationType] = createSignal<string>('tpg');
  const [simulationInputValue, setSimulationInputValue] = createSignal(100);
  const [isSimulating, setIsSimulating] = createSignal(false);
  const [simulationProgress, setSimulationProgress] = createSignal(0);
  const [tpgResults, setTpgResults] = createSignal<TPGResult[]>([]);
  const [coverageResults, setCoverageResults] = createSignal<CoverageResult[]>([]);
  const [distanceResults, setDistanceResults] = createSignal<DistanceResult[]>([]);
  const [gauntletResults, setGauntletResults] = createSignal<GauntletResult[]>([]);
  const [totalLandSamples, setTotalLandSamples] = createSignal(0);

  // Min distance state (persisted)
  const [minDistanceKm, setMinDistanceKm] = createSignal(
    (() => {
      try {
        const stored = localStorage.getItem('tpg_midpoint_multi_min_dist');
        return stored ? parseFloat(stored) || 0 : 0;
      } catch {
        return 0;
      }
    })(),
  );
  createEffect(minDistanceKm, (on) => {
    try {
      localStorage.setItem('tpg_midpoint_multi_min_dist', String(on));
    } catch {}
  });

  // Loading states
  const [isPageReady, setIsPageReady] = createSignal(false);
  const [, setIsWasmReady] = createSignal(false);
  const [loadingStatus, setLoadingStatus] = createSignal('Loading...');

  // Reactive cache for point locations
  const [locationCache, setLocationCache] = createSignal<Map<string, string>>(new Map());

  function getCoordKey(coord: Coordinate): string {
    return `${coord.lat.toFixed(4)},${coord.lng.toFixed(4)}`;
  }

  function getCachedLocation(coord: Coordinate): string | undefined {
    const key = getCoordKey(coord);
    return locationCache().get(key);
  }

  // The leaderboard, filled in by the debounced computation further down. Declared here: an effect's
  // compute runs as the effect is made, and the one below reads it.
  // The leaderboard is what the debounced computation below last worked out, and empty as soon as
  // there's nothing to rank (the page isn't ready, or no target is set): read off those two in the
  // flush they change, so the effect that starts the computation writes nothing itself.
  const [leaderboardResults, setLeaderboardResults] = createSignal<TeamLeaderboardResult[]>((last = []) =>
    (!isPageReady() || allTargetCoords().length === 0) && last.length > 0 ? [] : last,
  );
  const leaderboard = () => leaderboardResults();

  // Batch load locations for leaderboard when it changes
  createEffect(
    (): Array<{ lat: number; lng: number }> => {
      const results = leaderboard();
      if (results.length === 0) return [];

      const coordsToLookup: Array<{ lat: number; lng: number }> = [];
      // The cache as it is, unfollowed: the lookup below writes it, and must not ask again for that.
      const cache = untrack(() => locationCache());

      for (const result of results) {
        const keyA = getCoordKey(result.pointA);
        if (!cache.has(keyA)) coordsToLookup.push(result.pointA);

        const keyB = getCoordKey(result.pointB);
        if (!cache.has(keyB)) coordsToLookup.push(result.pointB);

        const keyMid = getCoordKey(result.midpoint);
        if (!cache.has(keyMid)) coordsToLookup.push(result.midpoint);
      }

      // plain copies: the points are the store's, and the apply half must not read a store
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

  // Precompute polygon inside-set for all team points combined
  const allTeamPoints = createMemo(() => {
    const pts: Point[] = [];
    for (const t of teams) {
      if (t.playerA.points.length > 0) pts.push(...t.playerA.points);
      if (t.playerB.points.length > 0) pts.push(...t.playerB.points);
    }
    return pts;
  });
  const teamInsideSet = usePolygonInsideSet(allTeamPoints);

  // Find best combination for a team across all targets (min distance to ANY target)
  function findBestPairForTeam(team: Team, targetCoords: Coordinate[], minDist: number, insideSet: Set<string>): TeamLeaderboardResult | null {
    const pointsA = applyPolygonFilter(team.playerA.points, insideSet);
    const pointsB = applyPolygonFilter(team.playerB.points, insideSet);
    if (pointsA.length === 0 || pointsB.length === 0) {
      return null;
    }

    if (targetCoords.length === 1) {
      const result = findBestPair(pointsA, pointsB, targetCoords[0], minDist);
      if (!result) return null;
      return {
        team,
        pointA: result.pointA,
        pointB: result.pointB,
        midpoint: result.midpoint,
        distanceToTarget: result.distanceToTarget!,
        distanceAB: result.distanceAB,
        matchedTargetIndex: 0,
      };
    }

    // Multi-target: find best pair per target, take the one with minimum distance
    let best: TeamLeaderboardResult | null = null;
    let bestDist = Infinity;

    for (let ti = 0; ti < targetCoords.length; ti++) {
      const result = findBestPair(pointsA, pointsB, targetCoords[ti], minDist);
      if (result && result.distanceToTarget! < bestDist) {
        bestDist = result.distanceToTarget!;
        best = {
          team,
          pointA: result.pointA,
          pointB: result.pointB,
          midpoint: result.midpoint,
          distanceToTarget: result.distanceToTarget!,
          distanceAB: result.distanceAB,
          matchedTargetIndex: ti,
        };
      }
    }

    return best;
  }

  // Debounced leaderboard computation

  createEffect(
    () => {
      const ready = isPageReady();
      const targetCoords = allTargetCoords();
      const minDist = minDistanceKm();
      void teams.length;
      // Track polygon filter changes
      const insideSet = teamInsideSet();
      polygonFilterActive();
      polygonFilterMode();
      const totalPoints = teams.reduce((sum, team) => sum + team.playerA.points.length + team.playerB.points.length, 0);
      return { ready, targetCoords, minDist, insideSet, totalPoints };
    },
    ({ ready, targetCoords, minDist, insideSet, totalPoints }) => {
      if (!ready || targetCoords.length === 0) return;

      // The timer reads the teams as they are when it fires.
      const timer = setTimeout(() => {
        const startTime = performance.now();
        const results: TeamLeaderboardResult[] = [];

        for (const team of teams) {
          const best = findBestPairForTeam(team, targetCoords, minDist, insideSet);
          if (best) {
            results.push(best);
          }
        }

        results.sort((a, b) => a.distanceToTarget - b.distanceToTarget);
        setLeaderboardResults(results);

        const elapsed = (performance.now() - startTime).toFixed(1);
        console.log(`[MidpointMulti] Leaderboard computed: ${results.length} teams (${totalPoints} points) in ${elapsed}ms`);
      }, 50);
      return () => clearTimeout(timer);
    },
  );

  // Bounds to fly to when a leaderboard result is selected
  const selectedLeaderboardBounds = createMemo((): [Coordinate, Coordinate] | null => {
    const idx = selectedLeaderboardIndex();
    if (idx === null || idx < 0) return null;
    const results = leaderboard();
    if (idx >= results.length) return null;
    const result = results[idx];
    return [result.pointA, result.pointB];
  });

  // Valid teams (both players have data)
  const validTeams = createMemo(() => teams.filter((t) => t.playerA.points.length > 0 && t.playerB.points.length > 0));

  // Build midpoints for all teams
  function buildTeamMidpoints(teamsToSimulate: Team[]): MidpointWithId[] {
    const allMidpoints: MidpointWithId[] = [];
    for (const team of teamsToSimulate) {
      for (const pointA of team.playerA.points) {
        for (const pointB of team.playerB.points) {
          const mid = getMidpoint(pointA, pointB);
          allMidpoints.push({ lat: mid.lat, lng: mid.lng, id: team.id });
        }
      }
    }
    return allMidpoints;
  }

  // Build midpoints grouped by team (for distance simulation)
  function buildMidpointsByTeam(teamsToSimulate: Team[]): Map<string, Coordinate[]> {
    const midpointsByTeam = new Map<string, Coordinate[]>();
    for (const team of teamsToSimulate) {
      const teamMidpoints: Coordinate[] = [];
      for (const pointA of team.playerA.points) {
        for (const pointB of team.playerB.points) {
          teamMidpoints.push(getMidpoint(pointA, pointB));
        }
      }
      midpointsByTeam.set(team.id, teamMidpoints);
    }
    return midpointsByTeam;
  }

  // Run simulation based on selected type
  async function runSimulation() {
    const teamsToSimulate = validTeams();
    if (teamsToSimulate.length < 2) return;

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
      const teamMap = new Map(teamsToSimulate.map((t) => [t.id, t]));

      if (simType === 'tpg') {
        const midpointsByTeam = buildMidpointsByTeam(teamsToSimulate);

        const { results } = await runTPGSimulation(midpointsByTeam, inputVal, (progress) => setSimulationProgress(progress));

        const tpgRes: TPGResult[] = results.map((r) => {
          const team = teamMap.get(r.teamId);
          return {
            participant: {
              id: r.teamId,
              name: team?.name ?? r.teamId,
              color: team?.color ?? '#888',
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
        const allMidpoints = buildTeamMidpoints(teamsToSimulate);
        if (allMidpoints.length === 0) {
          setIsSimulating(false);
          return;
        }

        const { results, totalLandSamples: landSamples } = await runCoverageSim(allMidpoints, inputVal, (progress) => setSimulationProgress(progress), true);

        const covRes: CoverageResult[] = results.map((r) => {
          const team = teamMap.get(r.id);
          return {
            participant: {
              id: r.id,
              name: team?.name ?? r.id,
              color: team?.color ?? '#888',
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
        const midpointsByTeam = buildMidpointsByTeam(teamsToSimulate);

        const { results, landSamples } = await runDistanceSimulationPerTeam(midpointsByTeam, inputVal, (progress) => setSimulationProgress(progress), true);

        const distRes: DistanceResult[] = results.map((r) => {
          const team = teamMap.get(r.id);
          return {
            participant: {
              id: r.id,
              name: team?.name ?? r.id,
              color: team?.color ?? '#888',
            },
            avgDistance: r.avgDistance,
            avgLandDistance: r.avgLandDistance,
          };
        });
        setDistanceResults(distRes);
        setTotalLandSamples(landSamples);
      } else if (simType === 'gauntlet') {
        const midpointsByTeam = buildMidpointsByTeam(teamsToSimulate);

        const { results } = await runGauntletSimulation(midpointsByTeam, inputVal, (progress) => setSimulationProgress(progress));

        const gauntRes: GauntletResult[] = results.map((r) => {
          const team = teamMap.get(r.id);
          return {
            participant: {
              id: r.id,
              name: team?.name ?? r.id,
              color: team?.color ?? '#888',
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
      console.error('[MidpointMulti] Simulation error:', error);
    } finally {
      setIsSimulating(false);
      setSimulationProgress(100);
    }
  }

  // Load saved targets and teams on mount with staged initialization
  async function start() {
    const mountStart = performance.now();
    console.log('[MidpointMulti] Mount starting...');

    const boundariesPromise = loadGeocoder();

    // Stage 1: Load basic UI state immediately
    loadTargets();

    // Shared link (incl. "Analyse this round") → open the import confirmation modal.
    if (hasURLState(location.search)) {
      const state = decodeURLState(location.search);
      if (state) {
        setImportState(state);
        setImportOpen(true);
      }
    }

    await new Promise((r) => requestAnimationFrame(r));
    console.log(`[MidpointMulti] UI painted in ${(performance.now() - mountStart).toFixed(0)}ms`);

    // Stage 2: Initialize WASM
    setLoadingStatus('Initializing calculations...');
    try {
      await initWasm();
      setIsWasmReady(true);
      console.log(`[MidpointMulti] WASM ready in ${(performance.now() - mountStart).toFixed(0)}ms`);
    } catch {
      console.warn('[MidpointMulti] WASM not available, using JS fallback');
    }

    // Stage 3: Load team data
    setLoadingStatus('Loading teams...');
    await new Promise((r) => setTimeout(r, 0));
    const teamLoadStart = performance.now();
    loadTeamsFromStorage();
    console.log(`[MidpointMulti] Teams loaded in ${(performance.now() - teamLoadStart).toFixed(0)}ms`);

    await boundariesPromise;
    console.log(`[MidpointMulti] Boundaries ready in ${(performance.now() - mountStart).toFixed(0)}ms`);

    setLoadingStatus('');
    setIsPageReady(true);
    console.log(`[MidpointMulti] Page ready in ${(performance.now() - mountStart).toFixed(0)}ms total`);
  }
  onSettled(() => {
    void start();
  });

  function handleSetTarget(coord: Coordinate) {
    // Set on first target (from context menu)
    if (targets.length > 0) {
      setTargetCoord(targets[0].id, coord);
    }
  }

  function handleMapClick(coord: Coordinate) {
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
    if (clickMode() === 'target') {
      handleSetTarget(coord);
      setClickMode(null);
    }
  }

  function handlePointRightClick(point: Point, team: Team, playerType: 'A' | 'B') {
    setClickedMidpoint(null);
    // Rank = the team's place in the (midpoint-distance-sorted) leaderboard.
    const place = leaderboard().findIndex((r) => r.team.id === team.id) + 1;
    setClickedPoint({
      coord: point,
      point,
      listType: playerType,
      isIgnored: false,
      rank: place > 0 ? place : undefined,
    });
    setClickedPointTeamName(team.name);
  }

  function handleMidpointRightClick(result: TeamLeaderboardResult, index: number) {
    setClickedPoint(null);
    setClickedMidpoint({
      coord: result.midpoint,
      result: {
        pointA: result.pointA,
        pointB: result.pointB,
        midpoint: result.midpoint,
        distanceAB: result.distanceAB,
        distanceToTarget: result.distanceToTarget,
      },
      rank: index,
      team: {
        name: result.team.name,
        color: result.team.color,
        playerAName: result.team.playerA.name,
        playerBName: result.team.playerB.name,
      },
    });
    setClickedPointTeamName(result.team.name);
  }

  function handleContextMenuClose() {
    setClickedPoint(null);
    setClickedMidpoint(null);
    setClickedVoronoiCell(null);
    setClickedPointTeamName('');
  }

  function handleVoronoiCellRightClick(cell: ClickedVoronoiCell) {
    setClickedPoint(null);
    setClickedMidpoint(null);
    setClickedVoronoiCell(cell);
  }

  return (
    <div class="h-full flex">
      {/* Control Panel */}
      <CollapsibleSidebar storageKey="multi">
        <div class="px-4 py-3 space-y-2">
          <ClassicNote scoring="midpoint" targets={midpointTargets} />
          {/* Target Input */}
          <TargetCard
            targets={targets}
            onUpdateTarget={updateTargetInput}
            onUpdateTargetLineEnd={updateTargetLineEnd}
            onAddTarget={addTargetEntry}
            onRemoveTarget={removeTargetEntry}
            onClearAll={clearTargetEntries}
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
            onBulkImport={bulkImportTargets}
            enableRoundImport
            provenance={midpointTargets.provenance}
            onProvenanceChange={midpointTargets.setProvenance}
            storageKey="analysis_target"
          />

          <CompareMode
            isPageReady={isPageReady}
            loadingStatus={loadingStatus}
            leaderboard={leaderboard}
            selectedLeaderboardIndex={selectedLeaderboardIndex}
            setSelectedLeaderboardIndex={setSelectedLeaderboardIndex}
            getCachedLocation={getCachedLocation}
            hasTarget={allTargetCoords().length > 0}
            validTeamsCount={validTeams().length}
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
            minDistanceKm={minDistanceKm}
            setMinDistanceKm={setMinDistanceKm}
            isMultiTarget={allTargetCoords().length > 1}
          />
        </div>
      </CollapsibleSidebar>

      {/* Map */}
      <MultiMap
        onMapClick={handleMapClick}
        onSetTarget={handleSetTarget}
        onContextMenuClose={handleContextMenuClose}
        clickedPoint={clickedPoint()}
        clickedMidpoint={clickedMidpoint()}
        clickedVoronoiCell={clickedVoronoiCell()}
        handleVoronoiCellRightClick={handleVoronoiCellRightClick}
        clickedPointTeamName={clickedPointTeamName()}
        flyToBounds={selectedLeaderboardBounds()}
        target={target}
        allTargets={allTargetCoords}
        teams={teams}
        validTeams={validTeams}
        leaderboard={leaderboard}
        selectedLeaderboardIndex={selectedLeaderboardIndex}
        setSelectedLeaderboardIndex={setSelectedLeaderboardIndex}
        handlePointRightClick={handlePointRightClick}
        handleMidpointRightClick={handleMidpointRightClick}
        showTarget={showTarget}
        setShowTarget={setShowTarget}
        showPoints={showPoints}
        setShowPoints={setShowPoints}
        showPaths={showPaths}
        setShowPaths={setShowPaths}
        showVoronoi={voronoiGate.active}
        setShowVoronoi={voronoiGate.request}
        voronoiOpacity={voronoiOpacity}
        setVoronoiOpacity={setVoronoiOpacity}
      />

      <VoronoiWarningModal gate={voronoiGate} />

      <ImportModal isOpen={importOpen()} state={importState()} onClose={() => setImportOpen(false)} onApply={handleImportApply} />
    </div>
  );
}

export default MidpointMulti;
