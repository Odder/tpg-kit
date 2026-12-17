import { type Accessor, createSignal, For, type Setter, Show, untrack } from 'solid-js';
import { Card } from '@tpg-kit/ui';
import { ExportButtons } from '@tpg-kit/ui';
import { TargetCard } from '@tpg-kit/widgets';
import { FlagText } from '@tpg-kit/ui';
import { DataSourcePicker } from '@tpg-kit/widgets';
import { PolygonFilter } from '@tpg-kit/widgets';
import * as polygonFilter from '../../stores/polygon-filter';
import { Leaderboard, LeaderboardItemMidpoint, useShowMore } from '@tpg-kit/widgets';
import { formatDistance } from '@tpg-kit/shell/settings';
import { distanceFormat, distanceUnit } from '@tpg-kit/shell/settings';
import { copyToClipboard, downloadTSV } from '@tpg-kit/browser';
import { midpointSingleDiscord, midpointSingleTSV } from '@tpg-kit/format';
import { midpointTargets } from '../../stores/targets';

const { targets, addTarget, removeTarget, clearTargets, updateTargetInput, updateTargetLineEnd, bulkImportTargets } = midpointTargets;
import type { Point, Coordinate, CombinationResult } from '@tpg-kit/geo';

interface ReflectionInfo {
  point: Coordinate;
  sourceList: 'A' | 'B';
  sourcePoint: Point;
  distanceFromSource: number;
  isGood: boolean;
}

interface DistanceSimResult {
  avgDistance: number;
  avgLandDistance: number;
  samples: number;
  landSamples: number;
}

export interface SingleModeProps {
  // Target picking
  pickingTargetId: Accessor<string | null>;
  pickingField: Accessor<'coord' | 'lineEnd' | null>;
  onPickTarget: (id: string, field: 'coord' | 'lineEnd') => void;
  onCancelPick: () => void;
  target: Accessor<Coordinate | null>;

  // Data sources
  sourcePoints: Accessor<Point[]>;
  secondaryPoints: Accessor<Point[]>;
  onSourceData: (points: Point[]) => void;
  onSecondaryData: (points: Point[]) => void;

  // List names
  listAName: Accessor<string>;
  listBName: Accessor<string>;
  updateListAName: (name: string) => void;
  updateListBName: (name: string) => void;

  // Stats
  uniqueListA: Accessor<Point[]>;
  uniqueListB: Accessor<Point[]>;
  totalCombinations: Accessor<number>;
  duplicateCount: Accessor<number>;
  ignoredCount: Accessor<number>;

  // Results
  results: Accessor<CombinationResult[]>;
  filterPoint: Accessor<{ point: Point; listType: 'A' | 'B' } | null>;
  clearFilter: () => void;
  selectedIndex: Accessor<number>;
  setSelectedIndex: Setter<number>;

  // Location cache
  getCachedLocation: (coord: { lat: number; lng: number }) => string | undefined;

  // Reflections info (for display in sidebar)
  reflectionsFromA: Accessor<ReflectionInfo[]>;
  reflectionsFromB: Accessor<ReflectionInfo[]>;
  showReflections: Accessor<boolean>;

  // Coverage quality simulation
  activeSourcePoints: Accessor<Point[]>;
  activeSecondaryPoints: Accessor<Point[]>;
  isDistanceSimulating: Accessor<boolean>;
  distanceSimProgress: Accessor<number>;
  distanceSampleCount: Accessor<number>;
  setDistanceSampleCount: Setter<number>;
  distanceSimResult: Accessor<DistanceSimResult | null>;
  runDistanceSimulation: () => void;

  // Computation settings
  midpointsLimit: Accessor<number>;
  minDistanceKm: Accessor<number>;
  updateLayer: (key: 'midpointsLimit' | 'minDistanceKm', value: number) => void;

  /** Whether multiple targets are active */
  isMultiTarget?: boolean;
}

const KM_TO_MILES = 0.621371;
const MILES_TO_KM = 1.609344;

export function SingleMode(props: SingleModeProps) {
  const pagination = useShowMore(() => props.results().length, 20);

  // Local state for Top N input - only applies on blur/Enter. It follows the actual value when that
  // changes externally (e.g., performance cap), and typing writes over it.
  const [topNInput, setTopNInput] = createSignal(() => {
    const limit = props.midpointsLimit();
    return limit ? String(limit) : '';
  });
  // Local state for min distance - stored in km internally, display may be miles.
  // Defaults to the global unit; this field only supports km/mi, so smoots → km. Seeded from the
  // setting when the page opens and the page's own from then on, hence untrack.
  const [minDistUnit, setMinDistUnit] = createSignal<'km' | 'mi'>(untrack(distanceUnit) === 'miles' ? 'mi' : 'km');
  // A switch of unit shows whole numbers, until a value is next applied.
  const [wholeKm, setWholeKm] = createSignal(false);
  // The field shows the minimum in the unit picked, started over when either changes, and typing writes over it.
  const [minDistInput, setMinDistInput] = createSignal(() => {
    const km = props.minDistanceKm();
    if (!(km > 0)) return '';
    return String(minDistUnit() === 'mi' ? Math.round(km * KM_TO_MILES) : wholeKm() ? Math.round(km) : km);
  });

  function applyTopNValue() {
    const val = parseInt(topNInput()) || 0;
    props.updateLayer('midpointsLimit', Math.max(0, val));
  }

  function applyMinDistValue() {
    const val = parseFloat(minDistInput()) || 0;
    const km = minDistUnit() === 'mi' ? val * MILES_TO_KM : val;
    props.updateLayer('minDistanceKm', Math.max(0, km));
    setWholeKm(false);
  }

  function toggleMinDistUnit() {
    setMinDistUnit(minDistUnit() === 'km' ? 'mi' : 'km');
    setWholeKm(true);
  }

  return (
    <>
      {/* Target */}
      <TargetCard
        targets={targets}
        onUpdateTarget={updateTargetInput}
        onUpdateTargetLineEnd={updateTargetLineEnd}
        onAddTarget={addTarget}
        onRemoveTarget={removeTarget}
        onClearAll={clearTargets}
        activePickTargetId={props.pickingTargetId()}
        activePickField={props.pickingField()}
        onPickTarget={props.onPickTarget}
        onCancelPick={props.onCancelPick}
        onBulkImport={bulkImportTargets}
        enableRoundImport
        provenance={midpointTargets.provenance}
        onProvenanceChange={midpointTargets.setProvenance}
        storageKey="midpoint_single_target"
      />

      {/* Datasets */}
      <Card
        title="Datasets"
        collapsible
        storageKey="midpoint_single_datasets"
        keepMounted
        headerRight={
          <div class="flex items-center gap-1.5 text-xs min-w-0">
            <span class="text-accent-blue truncate max-w-[60px]" title={props.listAName()}>
              {props.listAName()}
            </span>
            <span class="text-accent-blue flex-shrink-0">({props.uniqueListA().length})</span>
            <span class="text-text-muted flex-shrink-0">×</span>
            <span class="text-accent-purple truncate max-w-[60px]" title={props.listBName()}>
              {props.listBName()}
            </span>
            <span class="text-accent-purple flex-shrink-0">({props.uniqueListB().length})</span>
          </div>
        }
      >
        <div class="space-y-3">
          <div>
            <input
              type="text"
              value={props.listAName()}
              onBlur={(e) => props.updateListAName((e.target as HTMLInputElement).value)}
              onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
              class="text-xs text-accent-blue mb-1.5 font-medium bg-transparent border-b border-transparent hover:border-accent-blue/30 focus:border-accent-blue focus:outline-none w-full"
            />
            <DataSourcePicker storageKey="midpoint_single_list_a" onDataLoaded={props.onSourceData} />
          </div>
          <div>
            <input
              type="text"
              value={props.listBName()}
              onBlur={(e) => props.updateListBName((e.target as HTMLInputElement).value)}
              onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
              class="text-xs text-accent-purple mb-1.5 font-medium bg-transparent border-b border-transparent hover:border-accent-purple/30 focus:border-accent-purple focus:outline-none w-full"
            />
            <DataSourcePicker storageKey="midpoint_single_list_b" onDataLoaded={props.onSecondaryData} />
          </div>
        </div>

        <PolygonFilter
          storageKey="midpoint_single_polygon_filter"
          filter={polygonFilter}
          totalPoints={() => props.sourcePoints().length + props.secondaryPoints().length}
          filteredPoints={() => props.activeSourcePoints().length + props.activeSecondaryPoints().length}
        />

        {/* Stats footer */}
        <Show when={props.duplicateCount() > 0 || props.ignoredCount() > 0}>
          <div class="mt-2 text-xs space-y-0.5">
            <Show when={props.duplicateCount() > 0}>
              <div class="text-text-muted">
                {props.duplicateCount()} duplicate{props.duplicateCount() !== 1 ? 's' : ''} removed
              </div>
            </Show>
            <Show when={props.ignoredCount() > 0}>
              <div class="text-accent-orange">{props.ignoredCount()} ignored</div>
            </Show>
          </div>
        </Show>
      </Card>

      {/* Computation Settings */}
      <Card title="Settings" collapsible storageKey="midpoint_single_settings">
        <div class="space-y-3">
          {/* Top N */}
          <div class="flex items-center justify-between gap-2">
            <label class="text-xs text-text-secondary">Top N</label>
            <input
              type="number"
              min={0}
              max={100000}
              value={topNInput()}
              placeholder="All"
              onInput={(e) => setTopNInput(e.currentTarget.value)}
              onBlur={applyTopNValue}
              onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
              class="w-24 px-2 py-1 text-xs rounded bg-bg-tertiary border border-white/10 text-text-primary placeholder-text-muted focus:outline-none focus:border-accent-blue"
            />
          </div>

          {/* Min A-B Distance */}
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
        </div>
      </Card>

      {/* Results list */}
      <Show when={props.results().length > 0 || props.filterPoint()}>
        <Card
          title="Best Combinations"
          collapsible
          storageKey="calc_best_combinations"
          headerRight={
            <Show when={props.results().length > 0}>
              <ExportButtons
                onCopy={() => copyToClipboard(midpointSingleDiscord(props.results().slice(0, 20), props.getCachedLocation, distanceFormat()))}
                onDownload={() =>
                  downloadTSV(midpointSingleTSV(props.results().slice(0, 20), props.getCachedLocation, distanceFormat()), 'best-combinations.tsv')
                }
              />
            </Show>
          }
        >
          {/* Filter indicator */}
          <Show when={props.filterPoint()}>
            <div class="flex items-center justify-between mb-2 px-2 py-1.5 rounded-lg bg-accent-blue/10 border border-accent-blue/20">
              <div class="flex items-center gap-2 text-xs">
                <span class="text-accent-blue">🔍</span>
                <span class="text-text-secondary">
                  Filtered by{' '}
                  <span class={props.filterPoint()!.listType === 'A' ? 'text-accent-blue' : 'text-accent-purple'}>
                    <FlagText
                      text={
                        props.filterPoint()!.point.description ||
                        props.filterPoint()!.point.location ||
                        `${props.filterPoint()!.point.lat.toFixed(4)}, ${props.filterPoint()!.point.lng.toFixed(4)}`
                      }
                    />
                  </span>
                </span>
                <Show when={props.results().length > 0}>
                  <span class="text-text-muted">({props.results().length} results)</span>
                </Show>
              </div>
              <button class="text-xs text-text-muted hover:text-text-primary px-1.5 py-0.5 rounded hover:bg-white/10" onClick={() => props.clearFilter()}>
                ✕
              </button>
            </div>
          </Show>

          <Show when={props.results().length === 0 && props.filterPoint()}>
            <div class="text-xs text-text-muted text-center py-2">No results match this filter</div>
          </Show>

          <Show when={props.results().length > 0}>
            <Leaderboard
              selectedIndex={props.selectedIndex}
              setSelectedIndex={props.setSelectedIndex}
              accentColor="green"
              highlightCount={5}
              heightStorageKey="midpoint_single_lb"
              totalCount={props.results().length}
              visibleCount={pagination.visibleCount()}
              onShowMore={pagination.showMore}
            >
              {/* A row is a place in the ranking (its badge, its highlight and the selection go by its
                  number), and the pairs are worked out anew at every change: kept by position, a row
                  stays and shows whichever pair holds its place. */}
              <For each={pagination.slice(props.results())} keyed={false}>
                {(result, index) => (
                  <LeaderboardItemMidpoint
                    index={index}
                    pointA={result().pointA}
                    pointB={result().pointB}
                    midpoint={result().midpoint}
                    distance={result().distanceToTarget}
                    distanceAB={result().distanceAB}
                    getCachedLocation={props.getCachedLocation}
                    matchedTargetIndex={result().matchedTargetIndex}
                    isMultiTarget={props.isMultiTarget}
                  />
                )}
              </For>
            </Leaderboard>
          </Show>
        </Card>
      </Show>

      <Show when={!props.target() && props.sourcePoints().length > 0 && props.secondaryPoints().length > 0}>
        <div class="text-xs text-text-muted text-center py-2">Set a target to rank combinations by distance</div>
      </Show>

      {/* Coverage Quality - show when we have points in both lists */}
      <Show when={props.activeSourcePoints().length > 0 && props.activeSecondaryPoints().length > 0}>
        <Card title="Coverage Quality" collapsible defaultCollapsed storageKey="calc_coverage_quality">
          <div class="text-xs text-text-muted mb-2">Measures average distance from random points to nearest midpoint (lower = better coverage)</div>

          {/* Sample count input */}
          <div class="flex items-center gap-2 mb-3">
            <label class="text-xs text-text-secondary">Samples:</label>
            <input
              type="number"
              min="100"
              max="50000"
              step="1000"
              value={props.distanceSampleCount()}
              onInput={(e) => props.setDistanceSampleCount(Math.max(100, Math.min(50000, parseInt((e.target as HTMLInputElement).value) || 5000)))}
              disabled={props.isDistanceSimulating()}
              class="flex-1 px-2 py-1 text-xs rounded bg-bg-tertiary border border-white/10
                     text-text-primary placeholder-text-muted focus:outline-none focus:border-accent-blue
                     disabled:opacity-50"
            />
          </div>

          {/* Run button */}
          <button
            class={`w-full py-2 px-4 rounded-lg text-sm font-medium transition-all flex items-center justify-center gap-2
              ${props.isDistanceSimulating() ? 'bg-bg-tertiary text-text-muted cursor-not-allowed' : 'bg-accent-green text-white hover:bg-accent-green/80'}`}
            onClick={() => props.runDistanceSimulation()}
            disabled={props.isDistanceSimulating()}
          >
            <Show
              when={props.isDistanceSimulating()}
              fallback={
                <>
                  <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path
                      stroke-linecap="round"
                      stroke-linejoin="round"
                      stroke-width="2"
                      d="M9 19v-6a2 2 0 00-2-2H5a2 2 0 00-2 2v6a2 2 0 002 2h2a2 2 0 002-2zm0 0V9a2 2 0 012-2h2a2 2 0 012 2v10m-6 0a2 2 0 002 2h2a2 2 0 002-2m0 0V5a2 2 0 012-2h2a2 2 0 012 2v14a2 2 0 01-2 2h-2a2 2 0 01-2-2z"
                    />
                  </svg>
                  Measure Quality
                </>
              }
            >
              <svg class="w-4 h-4 animate-spin" fill="none" viewBox="0 0 24 24">
                <circle class="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" stroke-width="4"></circle>
                <path
                  class="opacity-75"
                  fill="currentColor"
                  d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"
                ></path>
              </svg>
              Running... {props.distanceSimProgress()}%
            </Show>
          </button>

          {/* Progress bar */}
          <Show when={props.isDistanceSimulating()}>
            <div class="mt-3 h-1.5 bg-bg-tertiary rounded-full overflow-hidden">
              <div class="h-full bg-accent-green transition-all duration-200" style={{ width: `${props.distanceSimProgress()}%` }} />
            </div>
          </Show>

          {/* Results */}
          <Show when={props.distanceSimResult() && !props.isDistanceSimulating()}>
            <div class="mt-3 pt-3 border-t border-white/5 space-y-2">
              <div class="flex justify-between items-center">
                <span class="text-xs text-text-secondary">Land avg:</span>
                <span class="text-sm font-medium text-accent-green">{formatDistance(props.distanceSimResult()!.avgLandDistance)}</span>
              </div>
              <div class="flex justify-between items-center">
                <span class="text-xs text-text-secondary">Global avg:</span>
                <span class="text-sm text-text-primary">{formatDistance(props.distanceSimResult()!.avgDistance)}</span>
              </div>
              <div class="text-[10px] text-text-muted text-center pt-1">
                {props.distanceSimResult()!.landSamples.toLocaleString('en-US')} land / {props.distanceSimResult()!.samples.toLocaleString('en-US')} total
                samples
              </div>
            </div>
          </Show>
        </Card>
      </Show>

      <Show when={props.sourcePoints().length === 0 || props.secondaryPoints().length === 0}>
        <div class="text-xs text-text-muted text-center py-4">
          Load both lists to see midpoints
          <Show when={props.sourcePoints().length > 0 || props.secondaryPoints().length > 0}>
            <br />
            <span class="text-accent-blue">Optionally set a target to find closest combinations</span>
          </Show>
        </div>
      </Show>
    </>
  );
}
