import { type Accessor, createSignal, For, type Setter, Show, untrack } from 'solid-js';
import { Card } from '@tpg-kit/ui';
import { SimulatorCard, SIMULATION_CONFIGS, type TPGResult, type CoverageResult, type DistanceResult, type GauntletResult } from '@tpg-kit/widgets';
import { ExportButtons } from '@tpg-kit/ui';
import { DatasetsTeams } from '@tpg-kit/widgets';
import { Leaderboard, LeaderboardItemMidpoint, useShowMore } from '@tpg-kit/widgets';
import { copyToClipboard, downloadTSV } from '@tpg-kit/browser';
import { distanceFormat, distanceUnit } from '@tpg-kit/shell/settings';
import { midpointMultiDiscord, midpointMultiTSV } from '@tpg-kit/format';
import * as analysis from '../../stores/analysis';
import { teams } from '../../stores/analysis';
import * as polygonFilter from '../../stores/polygon-filter';
import type { TeamLeaderboardResult } from '@tpg-kit/geo';

export interface CompareModeProps {
  // Loading state
  isPageReady: Accessor<boolean>;
  loadingStatus: Accessor<string>;

  // Leaderboard
  leaderboard: () => TeamLeaderboardResult[];
  selectedLeaderboardIndex: Accessor<number | null>;
  setSelectedLeaderboardIndex: Setter<number | null>;
  getCachedLocation: (coord: { lat: number; lng: number }) => string | undefined;

  // Target
  hasTarget: boolean;

  // Valid teams count
  validTeamsCount: number;

  // Simulation
  simulationType: Accessor<string>;
  setSimulationType: Setter<string>;
  isSimulating: Accessor<boolean>;
  simulationProgress: Accessor<number>;
  runSimulation: () => void;

  // Simulation input
  simulationInputValue: Accessor<number>;
  setSimulationInputValue: Setter<number>;

  // Simulation results
  tpgResults: Accessor<TPGResult[]>;
  coverageResults: Accessor<CoverageResult[]>;
  distanceResults: Accessor<DistanceResult[]>;
  gauntletResults: Accessor<GauntletResult[]>;
  totalLandSamples: Accessor<number>;

  // Min distance
  minDistanceKm: Accessor<number>;
  setMinDistanceKm: Setter<number>;

  /** Whether multiple targets are active */
  isMultiTarget?: boolean;
}

const KM_TO_MILES = 0.621371;
const MILES_TO_KM = 1.609344;

export function CompareMode(props: CompareModeProps) {
  const pagination = useShowMore(() => props.leaderboard().length, 20);

  // Min distance local UI state. Defaults to the global unit; this field only
  // supports km/mi, so a global smoots setting falls back to km here.
  // Seeded from the setting when the page opens, and the page's own from then on: it mustn't follow a
  // later change of the setting, hence untrack.
  const [minDistUnit, setMinDistUnit] = createSignal<'km' | 'mi'>(untrack(distanceUnit) === 'miles' ? 'mi' : 'km');
  // A switch of unit shows whole numbers, until a value is next applied.
  const [wholeKm, setWholeKm] = createSignal(false);
  // The field shows the minimum in the unit picked, started over when either changes, and typing writes over it.
  const [minDistInput, setMinDistInput] = createSignal(() => {
    const km = props.minDistanceKm();
    if (!(km > 0)) return '';
    return String(minDistUnit() === 'mi' ? Math.round(km * KM_TO_MILES) : wholeKm() ? Math.round(km) : km);
  });

  function applyMinDistValue() {
    const val = parseFloat(minDistInput()) || 0;
    const km = minDistUnit() === 'mi' ? val * MILES_TO_KM : val;
    props.setMinDistanceKm(Math.max(0, km));
    setWholeKm(false);
  }

  function toggleMinDistUnit() {
    setMinDistUnit(minDistUnit() === 'km' ? 'mi' : 'km');
    setWholeKm(true);
  }

  return (
    <>
      {/* Teams Section — sheet-row import lives in its smart input */}
      <DatasetsTeams storageKey="analysis" roster={analysis} polygonFilter={polygonFilter} />

      {/* Settings */}
      <Card title="Settings" collapsible storageKey="midpoint_multi_settings">
        <div class="flex items-center justify-between gap-2">
          <label class="text-xs text-text-secondary">Min A-B dist</label>
          <div class="flex items-center gap-1">
            <input
              type="number"
              min={0}
              value={minDistInput()}
              placeholder="Off"
              onInput={(e) => setMinDistInput(e.currentTarget.value)}
              onBlur={applyMinDistValue}
              onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
              class="w-20 px-2 py-1 text-xs rounded bg-bg-tertiary border border-white/10 text-text-primary placeholder-text-muted focus:outline-none focus:border-accent-blue"
            />
            <button
              class="px-1.5 py-1 text-[10px] font-medium rounded bg-bg-tertiary border border-white/10 text-text-secondary hover:text-text-primary hover:border-white/20 transition-colors"
              onClick={toggleMinDistUnit}
              title="Toggle km/miles"
            >
              {minDistUnit()}
            </button>
          </div>
        </div>
      </Card>

      {/* Loading indicator */}
      <Show when={!props.isPageReady() || props.loadingStatus()}>
        <Card title="Loading">
          <div class="flex items-center justify-center gap-3 py-8">
            <div class="w-5 h-5 border-2 border-accent-blue border-t-transparent rounded-full animate-spin" />
            <span class="text-sm text-text-muted">{props.loadingStatus() || 'Preparing data...'}</span>
          </div>
        </Card>
      </Show>

      {/* Leaderboard */}
      <Show when={props.isPageReady() && props.leaderboard().length > 0}>
        <Card
          title="Leaderboard"
          collapsible
          storageKey="analysis_leaderboard"
          headerRight={
            <ExportButtons
              onCopy={() => copyToClipboard(midpointMultiDiscord(props.leaderboard(), props.getCachedLocation, distanceFormat()))}
              onDownload={() => downloadTSV(midpointMultiTSV(props.leaderboard(), props.getCachedLocation, distanceFormat()), 'midpoint-leaderboard.tsv')}
            />
          }
        >
          <Leaderboard
            selectedIndex={props.selectedLeaderboardIndex}
            setSelectedIndex={props.setSelectedLeaderboardIndex}
            accentColor="green"
            highlightCount={3}
            heightStorageKey="midpoint_multi_lb"
            totalCount={props.leaderboard().length}
            visibleCount={pagination.visibleCount()}
            onShowMore={pagination.showMore}
          >
            {/* A row is a team's, kept by the team's id: the comparison is worked out anew at every change. */}
            <For each={pagination.slice(props.leaderboard())} keyed={(result) => result.team.id}>
              {(result, index) => (
                <LeaderboardItemMidpoint
                  index={index()}
                  pointA={result().pointA}
                  pointB={result().pointB}
                  midpoint={result().midpoint}
                  distance={result().distanceToTarget}
                  distanceAB={result().distanceAB}
                  getCachedLocation={props.getCachedLocation}
                  entity={{ name: result().team.name, color: result().team.color }}
                  matchedTargetIndex={result().matchedTargetIndex}
                  isMultiTarget={props.isMultiTarget}
                />
              )}
            </For>
          </Leaderboard>
        </Card>
      </Show>

      {/* No target set message */}
      <Show when={teams.length > 0 && props.validTeamsCount > 0 && !props.hasTarget}>
        <div class="text-xs text-text-muted text-center py-2">Set a target to see the leaderboard</div>
      </Show>

      {/* Monte Carlo Simulator */}
      <Show when={props.validTeamsCount >= 2}>
        <SimulatorCard
          title="Simulator"
          storageKey="analysis_simulator"
          simulationTypes={[SIMULATION_CONFIGS.teamTPG, SIMULATION_CONFIGS.coverage, SIMULATION_CONFIGS.distance, SIMULATION_CONFIGS.gauntlet]}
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
    </>
  );
}
