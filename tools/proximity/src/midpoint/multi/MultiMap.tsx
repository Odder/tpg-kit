import { type Accessor, createMemo, type Setter, Show } from 'solid-js';
import {
  Map as MapComponent,
  MapDisplayOptions,
  LayerIcons,
  type ClickedPoint,
  type ClickedMidpoint,
  type ClickedVoronoiCell,
  type TargetLabel,
} from '@tpg-kit/map';
import {
  MarkerLayer,
  ArcLayer,
  BatchedArcLayer,
  BatchedCircleLayer,
  BatchedMarkerLayer,
  PlayerVoronoiLayer,
  KmlOverlayLayer,
  type ArcDefinition,
  type CircleGroup,
  type MarkerDefinition,
} from '@tpg-kit/map';
import * as kmlOverlay from '../../stores/kml-overlay';
import { kmlData, kmlVisible } from '../../stores/kml-overlay';
import { getKmlLayerOption } from '@tpg-kit/map';
import * as polygonFilter from '../../stores/polygon-filter';
import { polygonFilterVisible, polygonFilterRawData } from '../../stores/polygon-filter';
import { getPolygonFilterLayerOption } from '@tpg-kit/map';
import { landOnlyDerived, setSettings, mapTheme } from '@tpg-kit/shell/settings';
import type { Coordinate, Team, Point, TeamLeaderboardResult } from '@tpg-kit/geo';

export interface MultiMapProps {
  // Map event handlers
  onMapClick: (coord: Coordinate) => void;
  onSetTarget: (coord: Coordinate) => void;
  onContextMenuClose: () => void;

  // Context menu state
  clickedPoint: ClickedPoint | null;
  clickedMidpoint: ClickedMidpoint | null;
  clickedVoronoiCell: ClickedVoronoiCell | null;
  handleVoronoiCellRightClick: (cell: ClickedVoronoiCell) => void;
  clickedPointTeamName: string;

  // Fly to bounds
  flyToBounds: [Coordinate, Coordinate] | null;

  // Target
  target: Accessor<Coordinate | null>;
  /** All valid target coordinates (for multi-target markers) */
  allTargets?: Accessor<Coordinate[]>;

  // Teams
  teams: Team[];
  validTeams: Accessor<Team[]>;
  leaderboard: () => TeamLeaderboardResult[];
  selectedLeaderboardIndex: Accessor<number | null>;
  setSelectedLeaderboardIndex: Setter<number | null>;

  // Point right-click handler
  handlePointRightClick: (point: Point, team: Team, playerType: 'A' | 'B') => void;
  // Midpoint right-click handler
  handleMidpointRightClick: (result: TeamLeaderboardResult, index: number) => void;

  // Display options
  showTarget: Accessor<boolean>;
  setShowTarget: Setter<boolean>;
  showPoints: Accessor<boolean>;
  setShowPoints: Setter<boolean>;
  showPaths: Accessor<boolean>;
  setShowPaths: Setter<boolean>;
  showVoronoi: Accessor<boolean>;
  /** May open a size warning instead of toggling directly (see useVoronoiGate). */
  setShowVoronoi: (checked: boolean) => void;
  /** Cell fill opacity in percent (5–100). */
  voronoiOpacity: Accessor<number>;
  setVoronoiOpacity: (value: number) => void;
}

export function MultiMap(props: MultiMapProps) {
  // Build target labels for context menu
  const targetLabels = createMemo((): TargetLabel[] => {
    const allTargets = props.allTargets?.() ?? (props.target() ? [props.target()!] : []);
    if (allTargets.length === 0) return [];
    if (allTargets.length === 1) return [{ coord: allTargets[0], label: 'target' }];
    return allTargets.map((c, i) => ({ coord: c, label: `Target #${i + 1}` }));
  });

  // Batched arcs for all team results
  const teamArcs = createMemo((): ArcDefinition[] => {
    if (!props.target() || props.leaderboard().length === 0) return [];

    const hasSelection = props.selectedLeaderboardIndex() !== null && props.selectedLeaderboardIndex()! >= 0;
    const arcs: ArcDefinition[] = [];

    props.leaderboard().forEach((result, index) => {
      const isSelected = props.selectedLeaderboardIndex() === index;
      const opacity = hasSelection ? (isSelected ? 1 : 0.15) : 0.8;

      arcs.push({
        start: result.pointA,
        end: result.midpoint,
        color: result.team.color,
        opacity,
      });
      arcs.push({
        start: result.pointB,
        end: result.midpoint,
        color: result.team.color,
        opacity,
      });
    });

    return arcs;
  });

  // Batched circle groups for all team points
  const teamPointGroups = createMemo((): CircleGroup[] => {
    const groups: CircleGroup[] = [];
    for (const team of props.teams) {
      if (team.playerA.points.length > 0) {
        groups.push({
          id: `${team.id}-a`,
          points: team.playerA.points,
          color: team.color,
          opacity: 1,
        });
      }
      if (team.playerB.points.length > 0) {
        groups.push({
          id: `${team.id}-b`,
          points: team.playerB.points,
          color: team.color,
          opacity: 1,
        });
      }
    }
    return groups;
  });

  // Helper to find team from group ID (for context menu)
  const findTeamAndPlayer = (groupId: string): { team: Team; playerType: 'A' | 'B' } | null => {
    for (const team of props.teams) {
      if (groupId === `${team.id}-a`) return { team, playerType: 'A' };
      if (groupId === `${team.id}-b`) return { team, playerType: 'B' };
    }
    return null;
  };

  // Batched markers for team results (point A, point B, midpoint for all teams)
  const teamResultMarkers = createMemo((): MarkerDefinition[] => {
    if (!props.target() || props.leaderboard().length === 0) return [];

    const hasSelection = props.selectedLeaderboardIndex() !== null && props.selectedLeaderboardIndex()! >= 0;
    const markers: MarkerDefinition[] = [];

    props.leaderboard().forEach((result, index) => {
      const isSelected = props.selectedLeaderboardIndex() === index;
      const opacity = hasSelection ? (isSelected ? 1 : 0.2) : 0.8;
      const ps = mapTheme().pointSize;
      const baseSize = isSelected ? ps + 5 : ps;
      const midpointSize = isSelected ? ps + 7 : ps + 2;

      markers.push({
        id: `${result.team.id}-point-a`,
        point: result.pointA,
        color: result.team.color,
        size: baseSize,
        opacity,
        group: 'point-a',
      });

      markers.push({
        id: `${result.team.id}-point-b`,
        point: result.pointB,
        color: result.team.color,
        size: baseSize,
        opacity,
        group: 'point-b',
      });

      markers.push({
        id: `${result.team.id}-midpoint`,
        point: result.midpoint,
        color: result.team.color,
        size: midpointSize,
        opacity,
        group: 'midpoint',
      });
    });

    return markers;
  });

  // Lookup for marker click handling
  const markerResultLookup = createMemo(() => {
    const lookup = new Map<string, { result: TeamLeaderboardResult; index: number }>();
    props.leaderboard().forEach((result, index) => {
      lookup.set(`${result.team.id}-point-a`, { result, index });
      lookup.set(`${result.team.id}-point-b`, { result, index });
      lookup.set(`${result.team.id}-midpoint`, { result, index });
    });
    return lookup;
  });

  return (
    <div class="flex-1 relative">
      <MapComponent
        targets={targetLabels()}
        onMapClick={props.onMapClick}
        onSetTarget={props.onSetTarget}
        onSelectMidpoint={(rank) => props.setSelectedLeaderboardIndex(rank)}
        onContextMenuClose={props.onContextMenuClose}
        clickedPoint={props.clickedPoint}
        clickedMidpoint={props.clickedMidpoint}
        clickedVoronoiCell={props.clickedVoronoiCell}
        showTargetOption={true}
        flyToBounds={props.flyToBounds}
        listAName={props.clickedPointTeamName ? `${props.clickedPointTeamName} · Player A` : 'Player A'}
        listBName={props.clickedPointTeamName ? `${props.clickedPointTeamName} · Player B` : 'Player B'}
      >
        {/* Target markers - render all targets */}
        <Show when={props.showTarget()}>
          {(() => {
            const allTargets = props.allTargets?.() ?? (props.target() ? [props.target()!] : []);
            return (
              <Show when={allTargets.length > 0}>
                <MarkerLayer
                  id="target"
                  points={allTargets}
                  color={mapTheme().targetColor}
                  size={mapTheme().targetSize}
                  strokeWidth={mapTheme().targetBorders ? 2 : 0}
                />
              </Show>
            );
          })()}
        </Show>

        {/* Voronoi layer — regions colored by the team whose point is closest */}
        <Show when={props.showVoronoi() && props.teams.length > 0}>
          <PlayerVoronoiLayer
            id="team-voronoi"
            players={props.teams
              .map((team) => ({
                id: team.id,
                name: team.name,
                color: team.color,
                points: [...team.playerA.points, ...team.playerB.points],
              }))
              .filter((t) => t.points.length > 0)}
            opacity={props.voronoiOpacity() / 100}
            onCellContextMenu={(teamId, pointIndex, clickedAt) => {
              const team = props.teams.find((t) => t.id === teamId);
              if (!team) return;
              const point = [...team.playerA.points, ...team.playerB.points][pointIndex];
              if (point) {
                props.handleVoronoiCellRightClick({
                  coord: clickedAt,
                  clickedAt,
                  ownerPoint: point,
                  ownerName: team.name,
                  ownerColor: team.color,
                });
              }
            }}
          />
        </Show>

        {/* All teams' player points */}
        <Show when={props.showPoints() && teamPointGroups().length > 0}>
          <BatchedCircleLayer
            id="team-points"
            groups={teamPointGroups()}
            minPixelRadius={mapTheme().pointSize}
            onContextMenu={(point, groupId) => {
              const result = findTeamAndPlayer(groupId);
              if (result) {
                props.handlePointRightClick(point, result.team, result.playerType);
              }
            }}
          />
        </Show>

        {/* Best midpoint paths when target is set */}
        <Show when={props.target() && props.leaderboard().length > 0 && props.showPaths()}>
          {/* Arcs - batched for performance */}
          <BatchedArcLayer id="leaderboard-arcs" arcs={teamArcs()} width={1} opacity={0.3} resolution={30} />

          {/* Team result markers - batched for performance */}
          <Show when={teamResultMarkers().length > 0}>
            <BatchedMarkerLayer
              id="leaderboard-team-markers"
              markers={teamResultMarkers()}
              onClick={(marker) => {
                const entry = markerResultLookup().get(marker.id);
                if (entry) {
                  const isSelected = props.selectedLeaderboardIndex() === entry.index;
                  props.setSelectedLeaderboardIndex(isSelected ? -1 : entry.index);
                }
              }}
              onContextMenu={(marker) => {
                const entry = markerResultLookup().get(marker.id);
                if (entry && marker.group === 'midpoint') {
                  props.handleMidpointRightClick(entry.result, entry.index);
                }
              }}
            />
          </Show>

          {/* Selected result arcs - dashed and highlighted */}
          <Show when={props.selectedLeaderboardIndex() !== null && props.selectedLeaderboardIndex()! >= 0}>
            {(() => {
              const result = () => props.leaderboard()[props.selectedLeaderboardIndex()!];
              return (
                <Show when={result()}>
                  <ArcLayer
                    id="leaderboard-selected-arc-a"
                    start={result().pointA}
                    end={result().midpoint}
                    color={result().team.color}
                    width={3}
                    dashArray={[4, 4]}
                  />
                  <ArcLayer
                    id="leaderboard-selected-arc-b"
                    start={result().pointB}
                    end={result().midpoint}
                    color={result().team.color}
                    width={3}
                    dashArray={[4, 4]}
                  />
                </Show>
              );
            })()}
          </Show>
        </Show>

        {/* KML overlay */}
        <Show when={kmlVisible() && kmlData()}>
          <KmlOverlayLayer id="midpoint-multi-kml" data={kmlData()!} />
        </Show>

        {/* Polygon filter overlay */}
        <Show when={polygonFilterVisible() && polygonFilterRawData()}>
          <KmlOverlayLayer id="midpoint-multi-polygon-filter" data={polygonFilterRawData()!} />
        </Show>

        {/* Display options */}
        <Show when={props.teams.length > 0}>
          <MapDisplayOptions
            layers={[
              {
                id: 'target',
                label: 'Target',
                icon: LayerIcons.target,
                color: mapTheme().targetColor,
                checked: props.showTarget(),
                onChange: (checked: boolean) => props.setShowTarget(checked),
                description: (() => {
                  const allTargets = props.allTargets?.() ?? (props.target() ? [props.target()!] : []);
                  if (allTargets.length === 0) return 'Not set';
                  return allTargets.length === 1 ? 'Target location' : `${allTargets.length} targets`;
                })(),
              },
              {
                id: 'points',
                label: 'Team Points',
                icon: LayerIcons.points,
                checked: props.showPoints(),
                onChange: (checked: boolean) => props.setShowPoints(checked),
                description: `${props.teams.reduce((sum, t) => sum + t.playerA.points.length + t.playerB.points.length, 0)} points`,
              },
              {
                id: 'paths',
                label: 'Connection Paths',
                icon: LayerIcons.paths,
                checked: props.showPaths(),
                onChange: (checked: boolean) => props.setShowPaths(checked),
                description: props.leaderboard().length > 0 ? `${(props.leaderboard().length).toLocaleString('en-US')} arcs` : 'Routes to target',
              },
              {
                id: 'voronoi',
                label: 'Voronoi Regions',
                icon: LayerIcons.voronoi,
                color: '#8b5cf6',
                checked: props.showVoronoi(),
                onChange: (checked: boolean) => props.setShowVoronoi(checked),
                description: 'Closest team regions',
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
              getKmlLayerOption(kmlOverlay),
              getPolygonFilterLayerOption(polygonFilter),
            ]}
            settings={[
              {
                id: 'landOnly',
                label: 'Land Only',
                checked: landOnlyDerived(),
                onChange: (checked: boolean) => setSettings({ landOnlyDerived: checked }),
                description: 'Filter derived points on water',
              },
            ]}
          />
        </Show>
      </MapComponent>
    </div>
  );
}
