import type { JSX } from '@solidjs/web';
import { type Accessor, createSignal, For, type Setter, Show } from 'solid-js';
import { Card } from '@tpg-kit/ui';
import { ExportButtons } from '@tpg-kit/ui';
import { useServices } from '../../services';
import { copyToClipboard } from '@tpg-kit/browser';
import {
  tpgDiscord, tpgTSV,
  coverageDiscord, coverageTSV,
  distanceDiscord, distanceTSV,
  gauntletDiscord, gauntletTSV,
} from '@tpg-kit/format';
import { downloadTSV } from '@tpg-kit/browser';
import type { CoverageResult, DistanceResult, GauntletResult, TPGResult } from '@tpg-kit/format';

// The result types are @tpg-kit/format's, from its simulator-types.ts.
export type { CoverageResult, DistanceResult, GauntletResult, SimulationParticipant, TPGResult } from '@tpg-kit/format';

/**
 * Simulation type configuration
 */
export interface SimulationTypeConfig {
  id: string;
  label: string;
  description: string;
  accentColor: 'green' | 'blue';
  inputLabel: string;
  inputMin: number;
  inputMax: number;
  inputStep: number;
  defaultValue: number;
}

/**
 * Props for SimulatorContent (just the UI, no Card wrapper)
 */
export interface SimulatorContentProps {
  // Available simulation types
  simulationTypes: SimulationTypeConfig[];

  // Current simulation type
  simulationType: Accessor<string>;
  setSimulationType: Setter<string>;

  // Simulation state
  isSimulating: Accessor<boolean>;
  simulationProgress: Accessor<number>;
  runSimulation: () => void;

  // Input value (games/samples count)
  inputValue: Accessor<number>;
  setInputValue: Setter<number>;

  // Results
  tpgResults: Accessor<TPGResult[]>;
  coverageResults: Accessor<CoverageResult[]>;
  distanceResults: Accessor<DistanceResult[]>;
  gauntletResults: Accessor<GauntletResult[]>;
  totalLandSamples: Accessor<number>;

  // Optional custom header content
  headerContent?: JSX.Element;
}

/**
 * Props for SimulatorCard (with Card wrapper)
 */
export interface SimulatorCardProps extends SimulatorContentProps {
  title?: string;
  storageKey?: string;
  defaultCollapsed?: boolean;
}

/**
 * SimulatorContent - Pure UI component for simulation controls and results
 * Use when you need custom Card wrapping or inline usage
 */
export function SimulatorContent(props: SimulatorContentProps) {
  const currentTypeConfig = () =>
    props.simulationTypes.find(t => t.id === props.simulationType()) ?? props.simulationTypes[0];

  // What the field shows: the value, until something is typed. The typed text stays while it reads
  // as the value there already is (a digit on the way to a number in range), and gives way to the
  // value when that changes. Kept in a signal, so another attribute changing can't write over it.
  const [inputText, setInputText] = createSignal(() => String(props.inputValue()));

  const accentClasses = () => {
    const color = currentTypeConfig()?.accentColor ?? 'green';
    if (color === 'blue') {
      return {
        tab: 'bg-accent-blue text-white',
        button: 'bg-accent-blue text-white hover:bg-accent-blue/80',
        progress: 'bg-accent-blue',
        border: 'border-accent-blue',
        description: 'bg-accent-blue/5 border-accent-blue/20',
      };
    }
    return {
      tab: 'bg-accent-green text-white',
      button: 'bg-accent-green text-white hover:bg-accent-green/80',
      progress: 'bg-accent-green',
      border: 'border-accent-green',
      description: 'bg-accent-green/5 border-accent-green/20',
    };
  };

  return (
    <div>
      {props.headerContent}

      {/* Simulation type toggle */}
      <div class="flex gap-1 p-1 bg-bg-tertiary rounded-lg mb-3">
        <For each={props.simulationTypes}>
          {(simType) => (
            <button
              class={`flex-1 px-2 py-1 text-[10px] rounded-md transition-all ${
                props.simulationType() === simType.id
                  ? simType.accentColor === 'green'
                    ? 'bg-accent-green text-white'
                    : 'bg-accent-blue text-white'
                  : 'text-text-secondary hover:text-text-primary hover:bg-white/5'
              }`}
              onClick={() => props.setSimulationType(simType.id)}
              disabled={props.isSimulating()}
            >
              {simType.label}
            </button>
          )}
        </For>
      </div>

      {/* Description */}
      <Show when={currentTypeConfig()?.description}>
        <div class={`text-[10px] text-text-muted mb-3 p-2 rounded-lg border ${accentClasses().description}`}>
          {currentTypeConfig()?.description}
        </div>
      </Show>

      {/* Input */}
      <div class="flex items-center gap-2 mb-3">
        <label class="text-xs text-text-secondary">{currentTypeConfig()?.inputLabel}:</label>
        <input
          type="number"
          min={currentTypeConfig()?.inputMin}
          max={currentTypeConfig()?.inputMax}
          step={currentTypeConfig()?.inputStep}
          value={inputText()}
          onInput={e => {
            const config = currentTypeConfig();
            setInputText(e.currentTarget.value);
            const val = parseInt(e.currentTarget.value) || config?.defaultValue || 100;
            props.setInputValue(Math.max(config?.inputMin || 10, Math.min(config?.inputMax || 1000000, val)));
          }}
          disabled={props.isSimulating()}
          class={`flex-1 px-2 py-1 text-xs rounded bg-bg-tertiary border border-white/10
                 text-text-primary placeholder-text-muted focus:outline-none focus:${accentClasses().border}
                 disabled:opacity-50`}
        />
      </div>

      {/* Run button */}
      <button
        class={`w-full py-2 px-4 rounded-lg text-sm font-medium transition-all flex items-center justify-center gap-2
          ${props.isSimulating()
            ? 'bg-bg-tertiary text-text-muted cursor-not-allowed'
            : accentClasses().button}`}
        onClick={() => props.runSimulation()}
        disabled={props.isSimulating()}
      >
        <Show when={props.isSimulating()} fallback={
          <>
            <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M14.752 11.168l-3.197-2.132A1 1 0 0010 9.87v4.263a1 1 0 001.555.832l3.197-2.132a1 1 0 000-1.664z" />
              <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
            </svg>
            Run Simulation
          </>
        }>
          <svg class="w-4 h-4 animate-spin" fill="none" viewBox="0 0 24 24">
            <circle class="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" stroke-width="4"></circle>
            <path class="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path>
          </svg>
          Running... {props.simulationProgress()}%
        </Show>
      </button>

      {/* Progress bar */}
      <Show when={props.isSimulating()}>
        <div class="mt-3 h-1.5 bg-bg-tertiary rounded-full overflow-hidden">
          <div
            class={`h-full transition-all duration-200 ${accentClasses().progress}`}
            style={{ width: `${props.simulationProgress()}%` }}
          />
        </div>
      </Show>

      {/* TPG Results */}
      <Show when={props.tpgResults().length > 0 && !props.isSimulating()}>
        <TPGResultsDisplay
          results={props.tpgResults()}
          label={currentTypeConfig()?.label ?? 'TPG'}
        />
      </Show>

      {/* Coverage Results */}
      <Show when={props.coverageResults().length > 0 && !props.isSimulating()}>
        <CoverageResultsDisplay
          results={props.coverageResults()}
          totalLandSamples={props.totalLandSamples()}
        />
      </Show>

      {/* Distance Results */}
      <Show when={props.distanceResults().length > 0 && !props.isSimulating()}>
        <DistanceResultsDisplay
          results={props.distanceResults()}
          totalLandSamples={props.totalLandSamples()}
        />
      </Show>

      {/* Gauntlet Results */}
      <Show when={props.gauntletResults().length > 0 && !props.isSimulating()}>
        <GauntletResultsDisplay results={props.gauntletResults()} />
      </Show>
    </div>
  );
}

/**
 * SimulatorCard - Complete Card with simulator controls
 * Use for standard usage when no extra content needed
 */
export function SimulatorCard(props: SimulatorCardProps) {
  return (
    <Card
      title={props.title ?? 'Simulator'}
      collapsible
      storageKey={props.storageKey ?? 'simulator'}
      defaultCollapsed={props.defaultCollapsed}
    >
      <SimulatorContent {...props} />
    </Card>
  );
}

/**
 * TPG Results Display Component
 */
function TPGResultsDisplay(props: { results: TPGResult[]; label: string }) {
  return (
    <div class="mt-3 pt-3 border-t border-white/5">
      <div class="text-xs text-text-muted mb-2 flex items-center justify-between">
        <span class="text-accent-green font-medium">{props.label} Results</span>
        <div class="flex items-center gap-2">
          <span>{props.results[0]?.configurationsPlayed ?? 0} games simulated</span>
          <ExportButtons
            onCopy={() => copyToClipboard(tpgDiscord(props.results))}
            onDownload={() => downloadTSV(tpgTSV(props.results), 'tpg-results.tsv')}
          />
        </div>
      </div>
      <div class="space-y-2">
        <For each={props.results}>
          {(result, index) => (
            <div
              class="p-2 rounded-lg bg-bg-tertiary/30 border-l-2"
              style={{ 'border-left-color': result.participant.color }}
            >
              {/* Header row */}
              <div class="flex items-center gap-2 mb-1">
                <span class="text-xs text-text-muted w-4">{index() + 1}.</span>
                <div
                  class="w-3 h-3 rounded-full flex-shrink-0"
                  style={{ background: result.participant.color }}
                />
                <span class="flex-1 text-sm font-medium text-text-primary truncate">
                  {result.participant.name}
                </span>
              </div>

              {/* Stats grid */}
              <div class="grid grid-cols-3 gap-2 text-center mt-2">
                <div class="bg-bg-tertiary/50 rounded p-1.5">
                  <div class="text-[10px] text-text-muted">Avg Position</div>
                  <div class="text-sm font-bold text-text-primary">
                    {result.avgPosition.toFixed(2)}
                  </div>
                </div>
                <div class="bg-bg-tertiary/50 rounded p-1.5">
                  <div class="text-[10px] text-text-muted">Avg Points</div>
                  <div class="text-sm font-bold text-accent-green">
                    {Math.round(result.avgPoints).toLocaleString('en-US')}
                  </div>
                </div>
                <div class="bg-bg-tertiary/50 rounded p-1.5">
                  <div class="text-[10px] text-text-muted">Win Rate</div>
                  <div class="text-sm font-bold text-accent-blue">
                    {result.winRate.toFixed(1)}%
                  </div>
                </div>
              </div>

              {/* Position distribution bar */}
              <div class="mt-2">
                <div class="text-[10px] text-text-muted mb-1">Position Distribution</div>
                <div class="flex h-3 rounded-full overflow-hidden bg-bg-tertiary">
                  {result.positionDistribution.map((count, pos) => {
                    const percent = (count / result.configurationsPlayed) * 100;
                    if (percent < 1) return null;
                    const colors = ['rgb(var(--tpg-accent-green))', 'rgb(var(--tpg-accent-blue))', 'rgb(var(--tpg-accent-purple))', '#f59e0b', 'rgb(var(--tpg-accent-red))', '#6b7280'];
                    return (
                      <div
                        class="h-full transition-all"
                        style={{
                          width: `${percent}%`,
                          background: colors[pos] || '#6b7280',
                        }}
                        title={`${pos + 1}${pos === 0 ? 'st' : pos === 1 ? 'nd' : pos === 2 ? 'rd' : 'th'}: ${percent.toFixed(1)}%`}
                      />
                    );
                  })}
                </div>
                <div class="flex justify-between text-[9px] text-text-muted mt-0.5">
                  <span>1st: {((result.positionDistribution[0] / result.configurationsPlayed) * 100).toFixed(0)}%</span>
                  <span>Top 3: {result.podiumRate.toFixed(0)}%</span>
                </div>
              </div>
            </div>
          )}
        </For>
      </div>
    </div>
  );
}

/**
 * Coverage Results Display Component
 */
function CoverageResultsDisplay(props: { results: CoverageResult[]; totalLandSamples: number }) {
  return (
    <div class="mt-3 pt-3 border-t border-white/5">
      <div class="text-xs text-text-muted mb-2 flex items-center justify-between">
        <span>Coverage Results</span>
        <div class="flex items-center gap-2">
          <span>{props.totalLandSamples.toLocaleString('en-US')} on land</span>
          <ExportButtons
            onCopy={() => copyToClipboard(coverageDiscord(props.results, props.totalLandSamples))}
            onDownload={() => downloadTSV(coverageTSV(props.results), 'coverage-results.tsv')}
          />
        </div>
      </div>
      <div class="space-y-1.5">
        <For each={props.results}>
          {(result, index) => (
            <div class="flex items-center gap-2 p-2 rounded-lg bg-bg-tertiary/30">
              <span class="text-xs text-text-muted w-4">{index() + 1}.</span>
              <div
                class="w-3 h-3 rounded-full flex-shrink-0"
                style={{ background: result.participant.color }}
              />
              <span class="flex-1 text-sm text-text-primary truncate">{result.participant.name}</span>
              <div class="text-right">
                <div class="text-xs font-medium text-text-primary">
                  {result.landPercent.toFixed(1)}%
                </div>
                <div class="text-[10px] text-text-muted">
                  {result.totalPercent.toFixed(1)}% global
                </div>
              </div>
            </div>
          )}
        </For>
      </div>
    </div>
  );
}

/**
 * Distance Results Display Component
 */
function DistanceResultsDisplay(props: { results: DistanceResult[]; totalLandSamples: number }) {
  const { formatDistance, distanceFormat } = useServices().settings;
  return (
    <div class="mt-3 pt-3 border-t border-white/5">
      <div class="text-xs text-text-muted mb-2 flex items-center justify-between">
        <span>Avg Distance (lower = better)</span>
        <div class="flex items-center gap-2">
          <span>{props.totalLandSamples.toLocaleString('en-US')} on land</span>
          <ExportButtons
            onCopy={() => copyToClipboard(distanceDiscord(props.results, distanceFormat()))}
            onDownload={() => downloadTSV(distanceTSV(props.results, distanceFormat()), 'distance-results.tsv')}
          />
        </div>
      </div>
      <div class="space-y-1.5">
        <For each={props.results}>
          {(result, index) => (
            <div class="flex items-center gap-2 p-2 rounded-lg bg-bg-tertiary/30">
              <span class="text-xs text-text-muted w-4">{index() + 1}.</span>
              <div
                class="w-3 h-3 rounded-full flex-shrink-0"
                style={{ background: result.participant.color }}
              />
              <span class="flex-1 text-sm text-text-primary truncate">{result.participant.name}</span>
              <div class="text-right">
                <div class="text-xs font-medium text-text-primary">
                  {formatDistance(result.avgLandDistance)}
                </div>
                <div class="text-[10px] text-text-muted">
                  {formatDistance(result.avgDistance)} global
                </div>
              </div>
            </div>
          )}
        </For>
      </div>
    </div>
  );
}

/**
 * Gauntlet Results Display Component
 */
function GauntletResultsDisplay(props: { results: GauntletResult[] }) {
  return (
    <div class="mt-3 pt-3 border-t border-white/5">
      <div class="text-xs text-text-muted mb-2 flex items-center justify-between">
        <span class="text-accent-orange font-medium">Gauntlet Results</span>
        <div class="flex items-center gap-2">
          <span>{props.results[0]?.gauntletsPlayed ?? 0} gauntlets simulated</span>
          <ExportButtons
            onCopy={() => copyToClipboard(gauntletDiscord(props.results))}
            onDownload={() => downloadTSV(gauntletTSV(props.results), 'gauntlet-results.tsv')}
          />
        </div>
      </div>
      <div class="space-y-2">
        <For each={props.results}>
          {(result, index) => (
            <div
              class="p-2 rounded-lg bg-bg-tertiary/30 border-l-2"
              style={{ 'border-left-color': result.participant.color }}
            >
              {/* Header row */}
              <div class="flex items-center gap-2 mb-1">
                <span class="text-xs text-text-muted w-4">{index() + 1}.</span>
                <div
                  class="w-3 h-3 rounded-full flex-shrink-0"
                  style={{ background: result.participant.color }}
                />
                <span class="flex-1 text-sm font-medium text-text-primary truncate">
                  {result.participant.name}
                </span>
              </div>

              {/* Stats grid */}
              <div class="grid grid-cols-3 gap-2 text-center mt-2">
                <div class="bg-bg-tertiary/50 rounded p-1.5">
                  <div class="text-[10px] text-text-muted">Avg Rank</div>
                  <div class="text-sm font-bold text-text-primary">
                    {result.avgRank.toFixed(2)}
                  </div>
                </div>
                <div class="bg-bg-tertiary/50 rounded p-1.5">
                  <div class="text-[10px] text-text-muted">Win Rate</div>
                  <div class="text-sm font-bold text-accent-orange">
                    {result.winRate.toFixed(1)}%
                  </div>
                </div>
                <div class="bg-bg-tertiary/50 rounded p-1.5">
                  <div class="text-[10px] text-text-muted">Avg Rounds</div>
                  <div class="text-sm font-bold text-accent-blue">
                    {result.avgRoundsLasted.toFixed(1)}
                  </div>
                </div>
              </div>

              {/* Rank distribution bar */}
              <div class="mt-2">
                <div class="text-[10px] text-text-muted mb-1">Rank Distribution</div>
                <div class="flex h-3 rounded-full overflow-hidden bg-bg-tertiary">
                  {result.rankDistribution.map((count, rank) => {
                    const percent = (count / result.gauntletsPlayed) * 100;
                    if (percent < 1) return null;
                    const colors = ['rgb(var(--tpg-accent-green))', 'rgb(var(--tpg-accent-blue))', 'rgb(var(--tpg-accent-purple))', '#f59e0b', 'rgb(var(--tpg-accent-red))', '#6b7280'];
                    return (
                      <div
                        class="h-full transition-all"
                        style={{
                          width: `${percent}%`,
                          background: colors[rank] || '#6b7280',
                        }}
                        title={`${rank + 1}${rank === 0 ? 'st' : rank === 1 ? 'nd' : rank === 2 ? 'rd' : 'th'}: ${percent.toFixed(1)}%`}
                      />
                    );
                  })}
                </div>
                <div class="flex justify-between text-[9px] text-text-muted mt-0.5">
                  <span>1st: {((result.rankDistribution[0] / result.gauntletsPlayed) * 100).toFixed(0)}%</span>
                  <span>Top 3: {(((result.rankDistribution[0] + result.rankDistribution[1] + result.rankDistribution[2]) / result.gauntletsPlayed) * 100).toFixed(0)}%</span>
                </div>
              </div>
            </div>
          )}
        </For>
      </div>
    </div>
  );
}

/**
 * Preset configurations for different game modes
 */
export const SIMULATION_CONFIGS = {
  /** Team TPG mode - 5 rounds (4 land, 1 water), midpoint-based */
  teamTPG: {
    id: 'tpg',
    label: 'Team TPG',
    description: 'Simulates TPG game configurations: 5 rounds (4 land, 1 water) with full scoring rules.',
    accentColor: 'green' as const,
    inputLabel: 'Games',
    inputMin: 10,
    inputMax: 1000000,
    inputStep: 10,
    defaultValue: 100,
  },
  /** TPG mode - 1 round (always land), closest point based */
  tpg: {
    id: 'tpg',
    label: 'TPG',
    description: 'Simulates TPG rounds: 1 round (always land) with full scoring rules.',
    accentColor: 'green' as const,
    inputLabel: 'Games',
    inputMin: 10,
    inputMax: 1000000,
    inputStep: 10,
    defaultValue: 100,
  },
  /** Coverage simulation */
  coverage: {
    id: 'coverage',
    label: 'Coverage',
    description: 'Determines what % of random points each participant wins (closest point).',
    accentColor: 'blue' as const,
    inputLabel: 'Samples',
    inputMin: 100,
    inputMax: 10000000,
    inputStep: 1000,
    defaultValue: 10000,
  },
  /** Distance simulation */
  distance: {
    id: 'distance',
    label: 'Distance',
    description: 'Measures average distance from random points to nearest point (lower = better).',
    accentColor: 'blue' as const,
    inputLabel: 'Samples',
    inputMin: 100,
    inputMax: 10000000,
    inputStep: 1000,
    defaultValue: 10000,
  },
  /** Gauntlet simulation - elimination mode */
  gauntlet: {
    id: 'gauntlet',
    label: 'Gauntlet',
    description: 'Elimination tournament: 4 land + 1 water rounds, repeat. Worst distance each round is eliminated.',
    accentColor: 'green' as const,
    inputLabel: 'Gauntlets',
    inputMin: 10,
    inputMax: 100000,
    inputStep: 10,
    defaultValue: 100,
  },
};
