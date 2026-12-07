import { type Accessor, For, type Setter, Show } from 'solid-js';
import { Card } from '@tpg-kit/ui';
import { ExportButtons } from '@tpg-kit/ui';
import { DatasetsPlayers } from '@tpg-kit/widgets';
import { Leaderboard, LeaderboardItemPoint, useShowMore } from '@tpg-kit/widgets';
import { SimulatorCard, SIMULATION_CONFIGS, type TPGResult, type CoverageResult, type DistanceResult, type GauntletResult } from '@tpg-kit/widgets';
import { copyToClipboard } from '@tpg-kit/browser';
import { closestMultiDiscord, closestMultiTSV } from '@tpg-kit/format';
import { downloadTSV } from '@tpg-kit/browser';
import { distanceFormat } from '@tpg-kit/shell/settings';
import { players } from '../stores/closest';
import * as closest from '../stores/closest';
import * as polygonFilter from '../stores/polygon-filter';
import type { Coordinate, PlayerLeaderboardResult } from '@tpg-kit/geo';

export interface MultiModeProps {
  leaderboard: () => PlayerLeaderboardResult[];
  selectedIndex: Accessor<number | null>;
  setSelectedIndex: Setter<number | null>;
  getCachedLocation: (coord: Coordinate) => string | undefined;
  hasTarget: boolean;
  isPageReady: Accessor<boolean>;
  loadingStatus: Accessor<string>;
  validPlayersCount: number;
  /** Whether multiple targets are active */
  isMultiTarget?: boolean;
  // Simulation props
  simulationType: Accessor<string>;
  setSimulationType: Setter<string>;
  isSimulating: Accessor<boolean>;
  simulationProgress: Accessor<number>;
  runSimulation: () => void;
  simulationInputValue: Accessor<number>;
  setSimulationInputValue: Setter<number>;
  tpgResults: Accessor<TPGResult[]>;
  coverageResults: Accessor<CoverageResult[]>;
  distanceResults: Accessor<DistanceResult[]>;
  gauntletResults: Accessor<GauntletResult[]>;
  totalLandSamples: Accessor<number>;
}

export function MultiMode(props: MultiModeProps) {
  const pagination = useShowMore(() => props.leaderboard().length, 20);

  const validPlayers = () => players.filter((p) => p.data.points.length > 0);

  return (
    <>
      {/* Players Section — Discord/name-list imports live in its smart input */}
      <DatasetsPlayers storageKey="closest" roster={closest} polygonFilter={polygonFilter} />

      {/* Loading indicator */}
      <Show when={!props.isPageReady() || props.loadingStatus()}>
        <Card title="Loading">
          <div class="flex items-center justify-center gap-3 py-4">
            <div class="w-5 h-5 border-2 border-accent-orange border-t-transparent rounded-full animate-spin" />
            <span class="text-sm text-text-muted">{props.loadingStatus() || 'Preparing...'}</span>
          </div>
        </Card>
      </Show>

      {/* Leaderboard */}
      <Show when={props.isPageReady() && props.leaderboard().length > 0}>
        <Card
          title={`Leaderboard (${props.leaderboard().length} players)`}
          collapsible
          storageKey="closest_multi_leaderboard"
          headerRight={
            <ExportButtons
              onCopy={() => copyToClipboard(closestMultiDiscord(props.leaderboard(), props.getCachedLocation, distanceFormat()))}
              onDownload={() => downloadTSV(closestMultiTSV(props.leaderboard(), props.getCachedLocation, distanceFormat()), 'closest-leaderboard.tsv')}
            />
          }
        >
          <Leaderboard
            selectedIndex={props.selectedIndex}
            setSelectedIndex={props.setSelectedIndex}
            accentColor="green"
            highlightCount={5}
            heightStorageKey="closest_multi_lb"
            totalCount={props.leaderboard().length}
            visibleCount={pagination.visibleCount()}
            onShowMore={pagination.showMore}
          >
            {/* A row is a player's, kept by the player's id: the results are worked out anew at every change. */}
            <For each={pagination.slice(props.leaderboard())} keyed={(result) => result.player.id}>
              {(result, index) => (
                <LeaderboardItemPoint
                  index={index()}
                  point={result().closestPoint}
                  distance={result().distanceToTarget}
                  getCachedLocation={props.getCachedLocation}
                  entity={{ name: result().player.name, color: result().player.color }}
                  matchedTargetIndex={result().matchedTargetIndex}
                  isMultiTarget={props.isMultiTarget}
                />
              )}
            </For>
          </Leaderboard>
        </Card>
      </Show>

      {/* Simulator */}
      <Show when={props.validPlayersCount >= 2}>
        <SimulatorCard
          title="Simulator"
          storageKey="closest_multi_simulator"
          simulationTypes={[SIMULATION_CONFIGS.tpg, SIMULATION_CONFIGS.coverage, SIMULATION_CONFIGS.distance, SIMULATION_CONFIGS.gauntlet]}
          simulationType={props.simulationType}
          setSimulationType={props.setSimulationType}
          isSimulating={props.isSimulating}
          simulationProgress={props.simulationProgress}
          runSimulation={props.runSimulation}
          inputValue={props.simulationInputValue}
          setInputValue={props.setSimulationInputValue}
          tpgResults={props.tpgResults}
          coverageResults={props.coverageResults}
          distanceResults={props.distanceResults}
          gauntletResults={props.gauntletResults}
          totalLandSamples={props.totalLandSamples}
        />
      </Show>

      {/* No target set message */}
      <Show when={players.length > 0 && validPlayers().length > 0 && !props.hasTarget}>
        <div class="text-xs text-text-muted text-center py-2">Set a target to see the leaderboard</div>
      </Show>
    </>
  );
}
