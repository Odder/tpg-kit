import { type Accessor, createEffect, createMemo, For, type Setter, Show } from 'solid-js';
import { Map as MapComponent, MapDisplayOptions, LayerIcons, type ClickedPoint, type ClickedVoronoiCell, type TargetLabel } from '@tpg-kit/map';
import {
  MarkerLayer,
  CircleLayer,
  ArcLayer,
  BatchedArcLayer,
  BatchedCircleLayer,
  BatchedMarkerLayer,
  VoronoiLayer,
  PlayerVoronoiLayer,
  ContourLayer,
  KmlOverlayLayer,
  type ArcDefinition,
  type CircleGroup,
  type MarkerDefinition,
} from '@tpg-kit/map';
import * as kmlOverlay from '../stores/kml-overlay';
import { kmlData, kmlVisible } from '../stores/kml-overlay';
import { getKmlLayerOption } from '@tpg-kit/map';
import * as polygonFilter from '../stores/polygon-filter';
import { polygonFilterVisible, polygonFilterRawData } from '../stores/polygon-filter';
import { getPolygonFilterLayerOption } from '@tpg-kit/map';
import { landOnlyDerived, setSettings, mapTheme, formatDistance } from '@tpg-kit/shell/settings';
import { getAntipode, setShowAntipodeZone, setAntipodeRadius } from '../stores/closest';
import { getDistanceToTarget } from '@tpg-kit/geo';
import { destination as turfDestination, point as turfPoint } from '@turf/turf';
import type { Coordinate, Point, PlayerData, ClosestPointResult, PlayerLeaderboardResult, ClosestGroup, TargetMode } from '@tpg-kit/geo';
import type { TargetEntry } from '@tpg-kit/widgets';
import type { GroupLeaderboardResult, MemberLeaderboardResult } from '../types';
import type { ClosestPlayer, ClosestMode } from '../stores/closest';

export type GroupViewMode = 'best' | 'all' | 'grouped';

export interface ClosestMapProps {
  mode: Accessor<ClosestMode>;
  validTargets: Accessor<(TargetEntry & { coord: Coordinate })[]>;
  targetCalcEntries: Accessor<{ coord: Coordinate; lineEnd?: Coordinate | null }[]>;
  targetMode: Accessor<TargetMode>;
  circleRadius: Accessor<number>;

  // Single mode
  singlePlayer: Accessor<PlayerData | null>;
  singleResults: Accessor<ClosestPointResult[]>;

  // Multi mode
  players: Accessor<ClosestPlayer[]>;
  validPlayers: Accessor<ClosestPlayer[]>;
  leaderboard: () => PlayerLeaderboardResult[];

  // Group mode
  groups: Accessor<ClosestGroup[]>;
  groupLeaderboard: () => GroupLeaderboardResult[];
  allPlayersLeaderboard: () => MemberLeaderboardResult[];
  groupedLeaderboard: () => MemberLeaderboardResult[];
  groupViewMode: Accessor<GroupViewMode>;

  // Antipode settings
  antipodeRadius: Accessor<number>;
  showAntipodeZone: Accessor<boolean>;

  // Selection and interaction
  selectedIndex: Accessor<number | null>;
  setSelectedIndex: Setter<number | null>;

  // Display options
  showTarget: Accessor<boolean>;
  setShowTarget: Setter<boolean>;
  showPoints: Accessor<boolean>;
  setShowPoints: Setter<boolean>;
  showPaths: Accessor<boolean>;
  setShowPaths: Setter<boolean>;
  showAllPaths: Accessor<boolean>;
  setShowAllPaths: Setter<boolean>;
  showIgnoredPoints: Accessor<boolean>;
  setShowIgnoredPoints: Setter<boolean>;
  singleIgnoredPoints: Accessor<Set<string>>;
  singleVisibleCount: Accessor<number>;
  showVoronoi: Accessor<boolean>;
  /** May open a size warning instead of toggling directly (see useVoronoiGate). */
  setShowVoronoi: (checked: boolean) => void;
  /** Cell fill opacity in percent (5–100). */
  voronoiOpacity: Accessor<number>;
  setVoronoiOpacity: (value: number) => void;

  // Event handlers
  onMapClick: (coord: Coordinate) => void;
  onSetTarget: (coord: Coordinate) => void;
  onContextMenuClose: () => void;
  handlePointRightClick: (point: Point, playerId?: string) => void;
  onAddToDataset?: (coord: Coordinate) => void;
  onIgnorePoint?: (point: Point) => void;
  onUnignorePoint?: (point: Point) => void;
  onRemovePoint?: (point: Point) => void;

  // Context menu state
  clickedPoint: ClickedPoint | null;
  clickedVoronoiCell: ClickedVoronoiCell | null;
  handleVoronoiCellRightClick: (cell: ClickedVoronoiCell) => void;

  // Fly to bounds
  flyToBounds: [Coordinate, Coordinate] | null;

  // Click mode for visual feedback
  clickMode?: Accessor<'target' | 'lineEnd' | null>;

  // Contour layer
  showContour: Accessor<boolean>;
  setShowContour: Setter<boolean>;
  contourData: Accessor<GeoJSON.FeatureCollection | null>;
  contourMode: Accessor<'auto' | 'manual'>;
  setContourMode: Setter<'auto' | 'manual'>;
  contourManualDist: Accessor<number>;
  setContourManualDist: Setter<number>;
  contourDist: Accessor<number>;
}

export function ClosestMap(props: ClosestMapProps) {
  // Use reactive accessors passed from parent (computed from store memos)
  const validTargetEntries = () => props.validTargets();
  const targetCalcEntries = () => props.targetCalcEntries();

  // First target for antipode
  const firstTarget = createMemo(() => {
    const valid = validTargetEntries();
    return valid.length > 0 ? valid[0].coord : null;
  });

  // Calculate antipode position from first target
  const antipode = createMemo(() => {
    const t = firstTarget();
    if (!t) return null;
    return getAntipode(t);
  });

  // Build target labels for context menu (includes mode/lineEnd/radius for distance calc)
  const targetLabels = createMemo((): TargetLabel[] => {
    const valid = validTargetEntries();
    if (valid.length === 0) return [];
    const tMode = props.targetMode();
    const cr = props.circleRadius();
    const single = valid.length === 1;
    return valid.map((t, i) => ({
      coord: t.coord,
      label: single ? 'target' : `Target #${i + 1}`,
      lineEnd: t.lineEnd,
      mode: tMode,
      circleRadius: cr,
    }));
  });

  // Helper: get the arc endpoint for a specific target index
  function getArcEndForTarget(point: Coordinate, targetIndex: number): Coordinate {
    const entries = targetCalcEntries();
    if (entries.length === 0) return point;
    const entry = entries[targetIndex] ?? entries[0];
    const tMode = props.targetMode();
    if (tMode === 'point') return entry.coord;
    const { nearestPoint } = getDistanceToTarget(point, entry.coord, tMode, entry.lineEnd, props.circleRadius());
    return nearestPoint;
  }

  // Single mode: arcs from points to their matched target
  // When showAllPaths is false, only show arcs for leaderboard-visible items
  const singleArcs = createMemo((): ArcDefinition[] => {
    if (props.mode() !== 'single' || targetCalcEntries().length === 0) return [];
    const results = props.singleResults();
    const sliced = props.showAllPaths() ? results : results.slice(0, props.singleVisibleCount());
    const hasSelection = props.selectedIndex() !== null && props.selectedIndex()! >= 0;

    return sliced.map((result, index) => {
      const isSelected = props.selectedIndex() === index;
      const opacity = hasSelection ? (isSelected ? 1 : 0.15) : 0.6;

      return {
        start: result.point,
        end: getArcEndForTarget(result.point, result.matchedTargetIndex ?? 0),
        color: result.isInAntipodeZone ? '#f97316' : mapTheme().colorA,
        opacity,
      };
    });
  });

  // Multi mode: arcs from each player's closest point to matched target
  const multiArcs = createMemo((): ArcDefinition[] => {
    if (props.mode() !== 'multi' || targetCalcEntries().length === 0) return [];
    const results = props.leaderboard();
    const hasSelection = props.selectedIndex() !== null && props.selectedIndex()! >= 0;

    return results.map((result, index) => {
      const isSelected = props.selectedIndex() === index;
      const opacity = hasSelection ? (isSelected ? 1 : 0.15) : 0.8;

      return {
        start: result.closestPoint,
        end: getArcEndForTarget(result.closestPoint, result.matchedTargetIndex ?? 0),
        color: result.player.color,
        opacity,
      };
    });
  });

  // Group mode: arcs depend on active view:
  //   - 'best':    one arc per group (best enabled member)
  //   - 'all':     one arc per enabled member, indexed by allPlayersLeaderboard
  //   - 'grouped': same members as 'all' but indexed by groupedLeaderboard
  const groupArcs = createMemo((): ArcDefinition[] => {
    if (props.mode() !== 'group' || targetCalcEntries().length === 0) return [];
    const hasSelection = props.selectedIndex() !== null && props.selectedIndex()! >= 0;

    const view = props.groupViewMode();
    if (view === 'all' || view === 'grouped') {
      const results = view === 'all' ? props.allPlayersLeaderboard() : props.groupedLeaderboard();
      return results.map((result, index) => {
        const isSelected = props.selectedIndex() === index;
        const opacity = hasSelection ? (isSelected ? 1 : 0.15) : 0.8;
        return {
          start: result.closestPoint,
          end: getArcEndForTarget(result.closestPoint, result.matchedTargetIndex ?? 0),
          color: result.group.color,
          opacity,
        };
      });
    }

    const results = props.groupLeaderboard();
    const arcs: ArcDefinition[] = [];
    results.forEach((result, index) => {
      if (!result.closestPoint) return;
      const isSelected = props.selectedIndex() === index;
      const opacity = hasSelection ? (isSelected ? 1 : 0.15) : 0.8;
      arcs.push({
        start: result.closestPoint,
        end: getArcEndForTarget(result.closestPoint, result.matchedTargetIndex ?? 0),
        color: result.group.color,
        opacity,
      });
    });
    return arcs;
  });

  // DEBUG: trace reactivity chain — remove after debugging
  createEffect(targetCalcEntries, (t) => {
    console.log('[ClosestMap] targetCalcEntries fired:', t.length, 'entries', t[0]?.coord);
  });
  createEffect(
    () => props.singleResults(),
    (r) => {
      console.log('[ClosestMap] singleResults fired:', r.length, 'results');
    },
  );
  createEffect(singleArcs, (a) => {
    console.log('[ClosestMap] singleArcs fired:', a.length, 'arcs', a.length > 0 ? { start: a[0].start, end: a[0].end } : null);
  });

  // Total points count for display options
  const totalPoints = createMemo(() => {
    if (props.mode() === 'single') {
      return props.singlePlayer()?.points.length || 0;
    } else if (props.mode() === 'group') {
      let sum = 0;
      for (const g of props.groups()) {
        for (const m of g.members) {
          if (m.enabled) sum += m.data.points.length;
        }
      }
      return sum;
    } else {
      return props.players().reduce((sum, p) => sum + p.data.points.length, 0);
    }
  });

  // Multi mode: batched circle groups for all players
  const playerPointGroups = createMemo((): CircleGroup[] => {
    if (props.mode() !== 'multi') return [];
    return props
      .players()
      .filter((player) => player.data.points.length > 0)
      .map((player) => ({
        id: player.id,
        points: player.data.points,
        color: player.color,
        opacity: 1,
      }));
  });

  // Multi mode: every player's closest-point marker, batched into one layer
  // (one MarkerLayer per player choked the map at ~300 players). Per-marker size
  // and opacity carry the selection highlight.
  const closestMarkers = createMemo((): MarkerDefinition[] => {
    if (props.mode() !== 'multi' || targetCalcEntries().length === 0) return [];
    const sel = props.selectedIndex();
    const hasSelection = sel !== null && sel >= 0;
    return props.leaderboard().map((result, index) => ({
      id: String(index),
      point: result.closestPoint,
      color: result.player.color,
      size: sel === index ? 12 : 8,
      opacity: hasSelection ? (sel === index ? 1 : 0.2) : 0.8,
    }));
  });

  // Group mode: batched circle groups, one per group, only enabled members' points
  const groupPointGroups = createMemo((): CircleGroup[] => {
    if (props.mode() !== 'group') return [];
    return props
      .groups()
      .map((group) => {
        const pts: Point[] = [];
        for (const member of group.members) {
          if (member.enabled && member.data.points.length > 0) {
            pts.push(...member.data.points);
          }
        }
        return {
          id: group.id,
          points: pts,
          color: group.color,
          opacity: 1,
        };
      })
      .filter((g) => g.points.length > 0);
  });

  return (
    <div class="flex-1 relative">
      <MapComponent
        targets={targetLabels()}
        onMapClick={props.onMapClick}
        onSetTarget={props.onSetTarget}
        onContextMenuClose={props.onContextMenuClose}
        clickedPoint={props.clickedPoint}
        clickedVoronoiCell={props.clickedVoronoiCell}
        showTargetOption={true}
        showDatasetOption={props.mode() === 'single'}
        onAddToDataset={props.onAddToDataset}
        onIgnorePoint={props.onIgnorePoint ? (point) => props.onIgnorePoint!(point) : undefined}
        onUnignorePoint={props.onUnignorePoint ? (point) => props.onUnignorePoint!(point) : undefined}
        flyToBounds={props.flyToBounds}
        listAName={props.mode() === 'single' ? 'Dataset' : 'Player'}
        listBName={props.mode() === 'single' ? 'Dataset' : 'Player'}
      >
        {/* ========== Single Mode ========== */}
        <Show when={props.mode() === 'single'}>
          {/* Voronoi layer */}
          <Show when={props.showVoronoi() && props.singlePlayer()?.points.length && props.singlePlayer()!.points.length >= 3}>
            <VoronoiLayer
              id="single-voronoi"
              midpoints={props.singlePlayer()!.points}
              opacity={props.voronoiOpacity() / 100}
              onCellContextMenu={(index, clickedAt) => {
                const point = props.singlePlayer()?.points[index];
                if (point) {
                  props.handleVoronoiCellRightClick({
                    coord: clickedAt,
                    clickedAt,
                    ownerPoint: point,
                  });
                }
              }}
            />
          </Show>

          {/* Ignored/excluded points — rendered below active so active points sit on top */}
          <Show when={props.showPoints() && props.showIgnoredPoints() && props.singleIgnoredPoints().size > 0 && props.singlePlayer()?.points.length}>
            <CircleLayer
              id="single-points-ignored"
              points={props.singlePlayer()!.points.filter((p) => props.singleIgnoredPoints().has(`${p.lat.toFixed(6)},${p.lng.toFixed(6)}`))}
              color="#ef4444"
              opacity={0.35}
              minPixelRadius={mapTheme().pointSize}
              strokeWidth={2}
              onContextMenu={(point) => props.handlePointRightClick(point)}
            />
          </Show>

          {/* Active (non-ignored) player points */}
          <Show when={props.showPoints() && props.singlePlayer()?.points.length}>
            <CircleLayer
              id="single-points"
              points={
                props.singleIgnoredPoints().size > 0
                  ? props.singlePlayer()!.points.filter((p) => !props.singleIgnoredPoints().has(`${p.lat.toFixed(6)},${p.lng.toFixed(6)}`))
                  : props.singlePlayer()!.points
              }
              color={mapTheme().colorA}
              minPixelRadius={mapTheme().pointSize}
              strokeWidth={mapTheme().pointBorders ? 1 : 0}
              onContextMenu={(point) => props.handlePointRightClick(point)}
            />
          </Show>

          {/* Arcs from points to target */}
          <Show when={props.showPaths() && targetCalcEntries().length > 0 && singleArcs().length > 0}>
            <BatchedArcLayer id="single-arcs" arcs={singleArcs()} width={1} opacity={0.3} resolution={30} />
          </Show>

          {/* Antipode zone points (highlighted) */}
          <Show when={props.showAntipodeZone()}>
            <CircleLayer
              id="single-antipode-points"
              points={props
                .singleResults()
                .filter((r) => r.isInAntipodeZone)
                .map((r) => r.point)}
              color="#f97316"
              minPixelRadius={mapTheme().pointSize + 1}
            />
          </Show>
        </Show>

        {/* ========== Multi Mode ========== */}
        <Show when={props.mode() === 'multi'}>
          {/* Voronoi layer */}
          <Show when={props.showVoronoi() && props.players().length > 0}>
            <PlayerVoronoiLayer
              id="multi-voronoi"
              players={props.players().map((p) => ({
                id: p.id,
                name: p.name,
                color: p.color,
                points: p.data.points,
              }))}
              opacity={props.voronoiOpacity() / 100}
              onCellContextMenu={(playerId, pointIndex, clickedAt) => {
                const player = props.players().find((p) => p.id === playerId);
                const point = player?.data.points[pointIndex];
                if (point && player) {
                  props.handleVoronoiCellRightClick({
                    coord: clickedAt,
                    clickedAt,
                    ownerPoint: point,
                    ownerName: player.name,
                    ownerColor: player.color,
                  });
                }
              }}
            />
          </Show>

          {/* All players' points - batched */}
          <Show when={props.showPoints() && playerPointGroups().length > 0}>
            <BatchedCircleLayer
              id="multi-player-points"
              groups={playerPointGroups()}
              minPixelRadius={mapTheme().pointSize}
              onContextMenu={(point, playerId) => props.handlePointRightClick(point, playerId)}
            />
          </Show>

          {/* Arcs from closest points to target */}
          <Show when={props.showPaths() && targetCalcEntries().length > 0 && multiArcs().length > 0}>
            <BatchedArcLayer id="multi-arcs" arcs={multiArcs()} width={1} opacity={0.3} resolution={30} />
          </Show>

          {/* Closest point markers for each player — batched into one layer */}
          <Show when={closestMarkers().length > 0}>
            <BatchedMarkerLayer
              id="multi-closest-markers"
              markers={closestMarkers()}
              onClick={(marker) => {
                const idx = Number(marker.id);
                props.setSelectedIndex(props.selectedIndex() === idx ? null : idx);
              }}
            />
          </Show>
        </Show>

        {/* ========== Group Mode ========== */}
        <Show when={props.mode() === 'group'}>
          {/* Voronoi layer — regions colored by the group whose point is closest */}
          <Show when={props.showVoronoi() && groupPointGroups().length > 0}>
            <PlayerVoronoiLayer
              id="group-voronoi"
              players={props
                .groups()
                .map((group) => ({
                  id: group.id,
                  name: group.name,
                  color: group.color,
                  points: group.members.flatMap((m) => (m.enabled ? m.data.points : [])),
                }))
                .filter((g) => g.points.length > 0)}
              opacity={props.voronoiOpacity() / 100}
              onCellContextMenu={(groupId, pointIndex, clickedAt) => {
                const group = props.groups().find((g) => g.id === groupId);
                const point = group?.members.flatMap((m) => (m.enabled ? m.data.points : []))[pointIndex];
                if (point && group) {
                  props.handleVoronoiCellRightClick({
                    coord: clickedAt,
                    clickedAt,
                    ownerPoint: point,
                    ownerName: group.name,
                    ownerColor: group.color,
                  });
                }
              }}
            />
          </Show>

          {/* All enabled members' points, batched per group */}
          <Show when={props.showPoints() && groupPointGroups().length > 0}>
            <BatchedCircleLayer
              id="group-points"
              groups={groupPointGroups()}
              minPixelRadius={mapTheme().pointSize}
              onContextMenu={(point, groupId) => props.handlePointRightClick(point, groupId)}
            />
          </Show>

          {/* Arcs — per-group in "best" view, per-member in "all players" view */}
          <Show when={props.showPaths() && targetCalcEntries().length > 0 && groupArcs().length > 0}>
            <BatchedArcLayer id="group-arcs" arcs={groupArcs()} width={1} opacity={0.3} resolution={30} />
          </Show>

          {/* Best-per-team view: one marker per group (best enabled member) */}
          <Show when={props.groupViewMode() === 'best' && targetCalcEntries().length > 0 && props.groupLeaderboard().length > 0}>
            {/* A marker is a team's, kept by the team's id: the ranking is worked out anew at every
                change, and a marker rebuilt with it would leave the map and come back. */}
            <For each={props.groupLeaderboard()} keyed={(result) => result.group.id}>
              {(result, index) => {
                const isSelected = () => props.selectedIndex() === index();
                const hasSelection = () => props.selectedIndex() !== null && props.selectedIndex()! >= 0;
                const opacity = () => (hasSelection() ? (isSelected() ? 1 : 0.2) : 0.8);

                return (
                  <Show when={result().closestPoint}>
                    {(point) => (
                      <MarkerLayer
                        id={`group-closest-${result().group.id}`}
                        points={[point()]}
                        color={result().group.color}
                        size={isSelected() ? 12 : 8}
                        opacity={opacity()}
                        onClick={() => props.setSelectedIndex(isSelected() ? null : index())}
                      />
                    )}
                  </Show>
                );
              }}
            </For>
          </Show>

          {/* Member-level views ('all' and 'grouped'): one marker per enabled member.
              Both views render the same points but indexed by different lists, so the
              selection highlight reads from the currently active list. */}
          <Show when={(props.groupViewMode() === 'all' || props.groupViewMode() === 'grouped') && targetCalcEntries().length > 0}>
            {/* A marker is a member's, kept by the member's id (in either list). */}
            <For each={props.groupViewMode() === 'all' ? props.allPlayersLeaderboard() : props.groupedLeaderboard()} keyed={(result) => result.member.id}>
              {(result, index) => {
                const isSelected = () => props.selectedIndex() === index();
                const hasSelection = () => props.selectedIndex() !== null && props.selectedIndex()! >= 0;
                const opacity = () => (hasSelection() ? (isSelected() ? 1 : 0.2) : 0.8);

                return (
                  <MarkerLayer
                    id={`group-member-closest-${result().member.id}`}
                    points={[result().closestPoint]}
                    color={result().group.color}
                    size={isSelected() ? 12 : 8}
                    opacity={opacity()}
                    onClick={() => props.setSelectedIndex(isSelected() ? null : index())}
                  />
                );
              }}
            </For>
          </Show>
        </Show>

        {/* Contour layer */}
        <Show when={props.showContour() && props.contourData()}>
          <ContourLayer id="closest-contour" data={props.contourData()!} />
        </Show>

        {/* KML overlay */}
        <Show when={kmlVisible() && kmlData()}>
          <KmlOverlayLayer id="closest-kml" data={kmlData()!} />
        </Show>

        {/* Polygon filter overlay */}
        <Show when={polygonFilterVisible() && polygonFilterRawData()}>
          <KmlOverlayLayer id="closest-polygon-filter" data={polygonFilterRawData()!} />
        </Show>

        {/* ========== On top of the rest ========== */}
        {/* Layers stack as they are written: the target, the antipode and the selection come after every
            cell, point, arc and overlay, so a dense dataset never covers them. */}

        {/* Target visualization - render ALL valid targets */}
        <Show when={props.showTarget()}>
          <For each={validTargetEntries()}>
            {(entry) => (
              <>
                {/* Target marker */}
                <MarkerLayer
                  id={`target-${entry.id}`}
                  points={[entry.coord]}
                  color={mapTheme().targetColor}
                  size={mapTheme().targetSize}
                  strokeWidth={mapTheme().targetBorders ? 2 : 0}
                />

                {/* Line mode: arc + end marker */}
                <Show when={props.targetMode() === 'line' && entry.lineEnd}>
                  <MarkerLayer
                    id={`target-line-end-${entry.id}`}
                    points={[entry.lineEnd!]}
                    color={mapTheme().targetColor}
                    size={mapTheme().targetSize}
                    strokeWidth={mapTheme().targetBorders ? 2 : 0}
                  />
                  <ArcLayer id={`target-line-${entry.id}`} start={entry.coord} end={entry.lineEnd!} color={mapTheme().targetColor} width={3} />
                </Show>

                {/* Circle mode: circle outline */}
                <Show when={props.targetMode() === 'circle'}>
                  <TargetCircle id={`target-circle-${entry.id}`} center={entry.coord} radiusKm={props.circleRadius()} color={mapTheme().targetColor} />
                </Show>
              </>
            )}
          </For>
        </Show>

        {/* Antipode marker */}
        <Show when={props.showAntipodeZone() && antipode()}>
          <MarkerLayer id="antipode" points={[antipode()!]} color="#f97316" size={mapTheme().targetSize} strokeWidth={mapTheme().targetBorders ? 2 : 0} />
        </Show>

        {/* Antipode zone circle */}
        <Show when={props.showAntipodeZone() && antipode()}>
          <AntipodeZoneCircle center={antipode()!} radiusKm={props.antipodeRadius()} />
        </Show>

        <Show when={props.mode() === 'single'}>
          {/* Selected result - highlighted */}
          <Show when={props.selectedIndex() !== null && props.selectedIndex()! >= 0}>
            {(() => {
              const idx = props.selectedIndex()!;
              const results = props.singleResults();
              const result = () => results[idx];

              return (
                <Show when={result() && targetCalcEntries().length > 0}>
                  <MarkerLayer
                    id="single-selected-point"
                    points={[result().point]}
                    color={result().isInAntipodeZone ? '#f97316' : mapTheme().colorA}
                    size={mapTheme().highlightSize + 2}
                    strokeWidth={mapTheme().highlightBorders ? 2 : 0}
                  />
                  <ArcLayer
                    id="single-selected-arc"
                    start={result().point}
                    end={getArcEndForTarget(result().point, result().matchedTargetIndex ?? 0)}
                    color={result().isInAntipodeZone ? '#f97316' : mapTheme().colorA}
                    width={3}
                    dashArray={[4, 4]}
                  />
                </Show>
              );
            })()}
          </Show>
        </Show>

        <Show when={props.mode() === 'multi'}>
          {/* Selected result arc */}
          <Show when={props.selectedIndex() !== null && props.selectedIndex()! >= 0}>
            {(() => {
              const idx = props.selectedIndex()!;
              const results = props.leaderboard();
              const result = () => results[idx];

              return (
                <Show when={result() && targetCalcEntries().length > 0}>
                  <ArcLayer
                    id="multi-selected-arc"
                    start={result().closestPoint}
                    end={getArcEndForTarget(result().closestPoint, result().matchedTargetIndex ?? 0)}
                    color={result().player.color}
                    width={3}
                    dashArray={[4, 4]}
                  />
                </Show>
              );
            })()}
          </Show>
        </Show>

        <Show when={props.mode() === 'group'}>
          {/* Selected result arc — reads from whichever list is active */}
          <Show when={props.selectedIndex() !== null && props.selectedIndex()! >= 0}>
            {(() => {
              const idx = props.selectedIndex()!;
              const result = () => {
                const view = props.groupViewMode();
                const list: Array<GroupLeaderboardResult | MemberLeaderboardResult> =
                  view === 'all' ? props.allPlayersLeaderboard() : view === 'grouped' ? props.groupedLeaderboard() : props.groupLeaderboard();
                return list[idx];
              };

              return (
                <Show when={result() && result().closestPoint && targetCalcEntries().length > 0}>
                  <ArcLayer
                    id="group-selected-arc"
                    start={result().closestPoint!}
                    end={getArcEndForTarget(result().closestPoint!, result().matchedTargetIndex ?? 0)}
                    color={result().group.color}
                    width={3}
                    dashArray={[4, 4]}
                  />
                </Show>
              );
            })()}
          </Show>
        </Show>

        {/* Display options */}
        <Show when={totalPoints() > 0 || validTargetEntries().length > 0}>
          <MapDisplayOptions
            layers={[
              {
                id: 'target',
                label: props.targetMode() === 'line' ? 'Target Line' : props.targetMode() === 'circle' ? 'Target Circle' : 'Target',
                icon: LayerIcons.target,
                color: mapTheme().targetColor,
                checked: props.showTarget(),
                onChange: (checked: boolean) => props.setShowTarget(checked),
                description:
                  validTargetEntries().length > 0
                    ? validTargetEntries().length > 1
                      ? `${validTargetEntries().length} targets`
                      : props.targetMode() === 'line'
                        ? 'Line segment'
                        : props.targetMode() === 'circle'
                          ? `${formatDistance(props.circleRadius())} radius`
                          : 'Target location'
                    : 'Not set',
              },
              {
                id: 'points',
                label: 'Source Points',
                icon: LayerIcons.points,
                color: mapTheme().colorA,
                checked: props.showPoints(),
                onChange: (checked: boolean) => props.setShowPoints(checked),
                description: `${totalPoints()} points`,
                subSettings:
                  props.mode() === 'single' && props.singleIgnoredPoints().size > 0
                    ? [
                        {
                          type: 'toggle' as const,
                          label: 'Show ignored',
                          value: props.showIgnoredPoints(),
                          onChange: (val: string | number | boolean) => props.setShowIgnoredPoints(val as boolean),
                        },
                      ]
                    : undefined,
              },
              {
                id: 'paths',
                label: 'Distance Lines',
                icon: LayerIcons.paths,
                checked: props.showPaths(),
                onChange: (checked: boolean) => props.setShowPaths(checked),
                description: props.showAllPaths() ? 'All points' : 'Visible only',
                subSettings:
                  props.mode() === 'single'
                    ? [
                        {
                          type: 'toggle' as const,
                          label: 'All',
                          value: props.showAllPaths(),
                          onChange: (val: string | number | boolean) => props.setShowAllPaths(val as boolean),
                        },
                      ]
                    : undefined,
              },
              {
                id: 'voronoi',
                label: 'Voronoi Regions',
                icon: LayerIcons.voronoi,
                color: '#8b5cf6',
                checked: props.showVoronoi(),
                onChange: (checked: boolean) => props.setShowVoronoi(checked),
                description: 'Closest point regions',
                subSettings: [
                  {
                    type: 'number' as const,
                    label: 'Opacity %',
                    value: props.voronoiOpacity(),
                    onChange: (val: string | number | boolean) => props.setVoronoiOpacity(val as number),
                    min: 5,
                    max: 100,
                  },
                ],
              },
              {
                id: 'contour',
                label: 'Threshold',
                icon: LayerIcons.contour,
                color: '#22c55e',
                checked: props.showContour(),
                onChange: (checked: boolean) => props.setShowContour(checked),
                description: props.contourDist() > 0 ? formatDistance(props.contourDist()) : 'No results',
                subSettings: [
                  {
                    type: 'select' as const,
                    label: 'Mode',
                    value: props.contourMode(),
                    options: [
                      { label: 'Auto', value: 'auto' },
                      { label: 'Manual', value: 'manual' },
                    ],
                    onChange: (val: string | number | boolean) => props.setContourMode(val as 'auto' | 'manual'),
                  },
                  ...(props.contourMode() === 'manual'
                    ? [
                        {
                          type: 'number' as const,
                          label: 'Distance',
                          isDistance: true,
                          value: props.contourManualDist(),
                          onChange: (val: string | number | boolean) => props.setContourManualDist(val as number),
                          min: 1,
                          max: 20000,
                        },
                      ]
                    : []),
                ],
              },
              {
                id: 'antipode',
                label: 'Antipode Zone',
                icon: LayerIcons.reflections,
                color: '#f97316',
                checked: props.showAntipodeZone(),
                onChange: (checked: boolean) => setShowAntipodeZone(checked),
                description: `${formatDistance(props.antipodeRadius())} radius`,
                subSettings: [
                  {
                    type: 'number' as const,
                    label: 'Radius',
                    isDistance: true,
                    value: props.antipodeRadius(),
                    onChange: (value: string | number | boolean) => setAntipodeRadius(value as number),
                    min: 1,
                    max: 1000,
                  },
                ],
              },
              getKmlLayerOption(kmlOverlay),
              getPolygonFilterLayerOption(polygonFilter),
            ]}
            settings={[
              {
                id: 'landOnly',
                label: 'Land Only',
                checked: landOnlyDerived(),
                onChange: (checked: boolean) => setSettings({ landOnlyDerived: checked }),
                description: 'Filter points on water',
              },
            ]}
          />
        </Show>
      </MapComponent>
    </div>
  );
}

// ========== Target Circle Component ==========

function circleSegments(radiusKm: number): number {
  return Math.min(256, Math.max(64, Math.round(radiusKm / 50) * 8));
}

interface TargetCircleProps {
  id: string;
  center: Coordinate;
  radiusKm: number;
  color: string;
}

function TargetCircle(props: TargetCircleProps) {
  const circleArcs = createMemo((): ArcDefinition[] => {
    const center = props.center;
    const origin = turfPoint([center.lng, center.lat]);
    const segments = circleSegments(props.radiusKm);
    const arcs: ArcDefinition[] = [];

    for (let i = 0; i < segments; i++) {
      const bearing1 = (i / segments) * 360 - 180;
      const bearing2 = ((i + 1) / segments) * 360 - 180;
      const dest1 = turfDestination(origin, props.radiusKm, bearing1, { units: 'kilometers' });
      const dest2 = turfDestination(origin, props.radiusKm, bearing2, { units: 'kilometers' });

      arcs.push({
        start: {
          lat: dest1.geometry.coordinates[1],
          lng: dest1.geometry.coordinates[0],
        },
        end: {
          lat: dest2.geometry.coordinates[1],
          lng: dest2.geometry.coordinates[0],
        },
        color: props.color,
        opacity: 0.7,
      });
    }

    return arcs;
  });

  return <BatchedArcLayer id={props.id} arcs={circleArcs()} width={3} opacity={0.7} resolution={10} />;
}

// ========== Antipode Zone Circle Component ==========

interface AntipodeZoneCircleProps {
  center: Coordinate;
  radiusKm: number;
}

export function AntipodeZoneCircle(props: AntipodeZoneCircleProps) {
  const circlePoints = createMemo(() => {
    const center = props.center;
    const origin = turfPoint([center.lng, center.lat]);
    const points: Coordinate[] = [];
    const segments = circleSegments(props.radiusKm);

    for (let i = 0; i <= segments; i++) {
      const bearing = (i / segments) * 360 - 180;
      const dest = turfDestination(origin, props.radiusKm, bearing, { units: 'kilometers' });
      points.push({
        lat: dest.geometry.coordinates[1],
        lng: dest.geometry.coordinates[0],
      });
    }

    return points;
  });

  const circleArcs = createMemo((): ArcDefinition[] => {
    const pts = circlePoints();
    const arcs: ArcDefinition[] = [];

    for (let i = 0; i < pts.length - 1; i++) {
      arcs.push({
        start: pts[i],
        end: pts[i + 1],
        color: '#f97316',
        opacity: 0.5,
      });
    }

    return arcs;
  });

  return <BatchedArcLayer id="antipode-zone-circle" arcs={circleArcs()} width={2} opacity={0.5} resolution={10} />;
}
