import { type Accessor, For, Show } from 'solid-js';
import { Card } from '@tpg-kit/ui';
import { TargetCard } from '@tpg-kit/widgets';
import { DataSourcePicker } from '@tpg-kit/widgets';
import { PolygonFilter } from '@tpg-kit/widgets';
import * as polygonFilter from '../../stores/polygon-filter';
import { generateContourLines } from './HeatmapMode';
import { formatDistance, convertDistance, kmFromDisplay, getDistanceUnitLabel, intervalPresets } from '@tpg-kit/shell/settings';
import { isWasmReady, wasmGenerateMergedContours } from '@tpg-kit/geo-wasm';
import type { Coordinate, Point } from '@tpg-kit/geo';

export type ContourDistMode = 'auto' | 'single';

export interface ContourModeProps {
  // Target
  targetInput: Accessor<string>;
  onTargetChange: (value: string) => void;
  target: Accessor<Coordinate | null>;
  // Click mode
  clickMode: Accessor<'target' | 'pointA' | 'pointB' | null>;
  toggleClickMode: (mode: 'target' | 'pointA' | 'pointB') => void;
  // Source points
  contourSources: Accessor<Point[]>;
  onSourceData: (points: Point[]) => void;
  // Contour settings
  contourInterval: Accessor<number>;
  setContourInterval: (value: number) => void;
  contourResolution: Accessor<number>;
  setContourResolution: (value: number) => void;
  // Distance mode: auto intervals vs single distance
  contourDistMode: Accessor<ContourDistMode>;
  setContourDistMode: (mode: ContourDistMode) => void;
  contourSingleDist: Accessor<number>;
  setContourSingleDist: (value: number) => void;
}

/** 10 distinguishable colors for source point markers */
export const SOURCE_PALETTE = [
  '#3b82f6', // blue
  '#ef4444', // red
  '#22c55e', // green
  '#f59e0b', // amber
  '#a855f7', // purple
  '#06b6d4', // cyan
  '#f97316', // orange
  '#ec4899', // pink
  '#14b8a6', // teal
  '#8b5cf6', // violet
];

export function getSourceColor(index: number): string {
  return SOURCE_PALETTE[index % SOURCE_PALETTE.length];
}

// ─── Color helpers ──────────────────────────────────────────

/** Map a distance (km) to a green→yellow→orange→red color */
function contourColor(distKm: number): string {
  const t = Math.max(0, Math.min(1, distKm / 10000));
  const stops = [
    [0x22, 0xc5, 0x5e], // green
    [0xea, 0xb3, 0x08], // yellow
    [0xf9, 0x73, 0x16], // orange
    [0xef, 0x44, 0x44], // red
  ];
  const scaled = t * (stops.length - 1);
  const i = Math.min(Math.floor(scaled), stops.length - 2);
  const f = scaled - i;
  const r = Math.round(stops[i][0] + f * (stops[i + 1][0] - stops[i][0]));
  const g = Math.round(stops[i][1] + f * (stops[i + 1][1] - stops[i][1]));
  const b = Math.round(stops[i][2] + f * (stops[i + 1][2] - stops[i][2]));
  return `#${r.toString(16).padStart(2, '0')}${g.toString(16).padStart(2, '0')}${b.toString(16).padStart(2, '0')}`;
}

// ─── Public API ─────────────────────────────────────────────

/**
 * Generate merged contour lines for multiple source points.
 *
 * Uses WASM for fast contour generation + polygon union when available.
 * Falls back to JS-only contour generation (without union) otherwise.
 */
export function generateMergedContours(sources: Point[], target: Coordinate, thresholds: number[], numPoints: number): GeoJSON.FeatureCollection {
  if (sources.length === 0 || thresholds.length === 0) {
    return { type: 'FeatureCollection', features: [] };
  }

  // Try WASM path (fast contour generation + polygon union in Rust)
  if (isWasmReady()) {
    const result = wasmGenerateMergedContours(sources, target, thresholds, numPoints);
    if (result) return result;
  }

  // JS fallback: generate per-source contours without union
  if (sources.length === 1) {
    return generateContourLines(sources[0], target, thresholds, numPoints);
  }

  const features: GeoJSON.Feature[] = [];
  for (const source of sources) {
    const result = generateContourLines(source, target, thresholds, numPoints);
    for (const feat of result.features) {
      features.push(feat);
    }
  }
  return { type: 'FeatureCollection', features };
}

// ─── Component ──────────────────────────────────────────────

export function ContourMode(props: ContourModeProps) {
  return (
    <>
      <TargetCard
        value={props.targetInput}
        onInput={props.onTargetChange}
        isPickMode={props.clickMode() === 'target'}
        onPickModeToggle={() => props.toggleClickMode('target')}
        storageKey="contour_target"
      />

      <Card title="Source Points" collapsible storageKey="contour_sources">
        <DataSourcePicker storageKey="contour_sources" onDataLoaded={(points) => props.onSourceData(points)} />
        <PolygonFilter storageKey="contour_polygon_filter" filter={polygonFilter} />
        <Show when={props.contourSources().length > 0}>
          <div class="mt-2 text-xs text-text-muted">
            {props.contourSources().length} source point{props.contourSources().length !== 1 ? 's' : ''} loaded
          </div>
        </Show>
      </Card>

      <Card title="Contour Distance" collapsible storageKey="contour_distance">
        <div class="space-y-3">
          <div class="text-xs text-text-muted">
            Distance rings showing where your teammate can place a point so the best midpoint is within N {getDistanceUnitLabel()} of the target
          </div>

          {/* Auto / Single toggle */}
          <div class="flex gap-1 p-0.5 bg-bg-tertiary rounded-lg">
            <button
              type="button"
              class={`flex-1 text-xs px-2 py-1.5 rounded-md transition-all ${
                props.contourDistMode() === 'auto' ? 'bg-bg-secondary text-text-primary shadow-sm' : 'text-text-muted hover:text-text-secondary'
              }`}
              onClick={() => props.setContourDistMode('auto')}
            >
              Auto Intervals
            </button>
            <button
              type="button"
              class={`flex-1 text-xs px-2 py-1.5 rounded-md transition-all ${
                props.contourDistMode() === 'single' ? 'bg-bg-secondary text-text-primary shadow-sm' : 'text-text-muted hover:text-text-secondary'
              }`}
              onClick={() => props.setContourDistMode('single')}
            >
              Single Distance
            </button>
          </div>

          {/* Auto: interval selector buttons */}
          <Show when={props.contourDistMode() === 'auto'}>
            <div class="space-y-2">
              <div class="text-xs text-text-muted">Interval</div>
              <div class="flex flex-wrap gap-1.5">
                <For each={intervalPresets()}>
                  {(opt) => (
                    <button
                      type="button"
                      class={`text-xs px-2 py-1 rounded transition-all border ${
                        Math.abs(props.contourInterval() - opt.km) < 0.01
                          ? 'border-white/30 text-text-primary bg-white/10'
                          : 'border-white/10 text-text-muted hover:text-text-secondary hover:border-white/20'
                      }`}
                      onClick={() => props.setContourInterval(opt.km)}
                    >
                      {opt.display.toLocaleString('en-US')} {getDistanceUnitLabel()}
                    </button>
                  )}
                </For>
              </div>
            </div>
          </Show>

          {/* Single: distance input */}
          <Show when={props.contourDistMode() === 'single'}>
            <div class="space-y-2">
              <div class="text-xs text-text-muted">Distance ({getDistanceUnitLabel()})</div>
              <input
                type="number"
                min={Math.max(1, Math.round(convertDistance(50)))}
                max={Math.round(convertDistance(20000))}
                step="any"
                value={Math.round(convertDistance(props.contourSingleDist()) * 100) / 100}
                onInput={(e) => {
                  const val = parseFloat(e.currentTarget.value);
                  if (!isNaN(val) && val > 0) props.setContourSingleDist(kmFromDisplay(val));
                }}
                class="w-full bg-bg-tertiary border border-white/10 rounded-lg px-3 py-2 text-sm text-text-primary focus:outline-none focus:ring-2 focus:ring-accent-blue/50"
                placeholder="e.g. 500"
              />
              <div class="text-xs text-text-muted">Single contour at exactly {formatDistance(props.contourSingleDist())}</div>
            </div>
          </Show>
        </div>
      </Card>

      <Card title="Resolution" collapsible storageKey="contour_resolution">
        <div class="space-y-2">
          <div class="flex items-center justify-between">
            <span class="text-xs text-text-muted">Points per contour</span>
            <span class="text-xs text-text-secondary">{props.contourResolution()} pts</span>
          </div>
          <input
            type="range"
            min="36"
            max="720"
            step="36"
            value={props.contourResolution()}
            onChange={(e) => props.setContourResolution(parseInt(e.currentTarget.value))}
            class="w-full accent-accent-blue"
          />
          <div class="flex justify-between text-xs text-text-muted">
            <span>Fast (36)</span>
            <span>Smooth (720)</span>
          </div>
        </div>
      </Card>

      {/* Legend */}
      <Show when={props.contourSources().length > 0 && props.target()}>
        <Card title="Legend" collapsible storageKey="contour_legend">
          <div class="space-y-2">
            {/* Source points */}
            <div class="text-xs text-text-muted font-medium">Source points</div>
            <div class="space-y-1">
              <For each={props.contourSources()}>
                {(source, i) => (
                  <div class="flex items-center gap-2 text-xs">
                    <div class="w-3 h-3 rounded-full flex-shrink-0" style={{ 'background-color': getSourceColor(i()) }} />
                    <span class="text-text-secondary truncate">{source.description || source.location || `Source ${i() + 1}`}</span>
                  </div>
                )}
              </For>
            </div>

            {/* Contour color bar */}
            <Show when={props.contourDistMode() === 'auto'}>
              <div class="border-t border-white/10 pt-2 mt-2">
                <div class="text-xs text-text-muted font-medium mb-1">Contour distance</div>
                <div
                  class="h-3 rounded"
                  style={{
                    background: 'linear-gradient(to right, #22c55e, #eab308, #f97316, #ef4444)',
                  }}
                />
                <div class="flex justify-between text-xs text-text-muted mt-0.5">
                  <span>0 {getDistanceUnitLabel()}</span>
                  <span>{formatDistance(10000)}</span>
                </div>
                <div class="text-xs text-text-muted mt-1">Each ring = {formatDistance(props.contourInterval())} interval</div>
              </div>
            </Show>
            <Show when={props.contourDistMode() === 'single'}>
              <div class="border-t border-white/10 pt-2 mt-2">
                <div class="flex items-center gap-2 text-xs">
                  <div class="w-4 h-0.5 rounded" style={{ 'background-color': contourColor(props.contourSingleDist()) }} />
                  <span class="text-text-muted">{formatDistance(props.contourSingleDist())} contour</span>
                </div>
              </div>
            </Show>
          </div>
        </Card>
      </Show>
    </>
  );
}
