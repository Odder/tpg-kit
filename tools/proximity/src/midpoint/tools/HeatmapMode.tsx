import { Show, For, type Accessor, createSignal, createEffect, on } from 'solid-js';
import { Card } from '@tpg-kit/ui';
import { CoordinateInput } from '@tpg-kit/widgets';
import { TargetCard } from '@tpg-kit/widgets';
import { parseCoordinate } from '@tpg-kit/geo';
import { formatDistance, getDistanceUnitLabel, intervalPresets, ringPresets } from '@tpg-kit/shell/settings';
import { getMidpoint, getDistance } from '@tpg-kit/geo';
import type { HeatmapColorMode } from '@tpg-kit/map';
import type { Coordinate } from '@tpg-kit/geo';

export interface HeatmapModeProps {
  // Target
  targetInput: Accessor<string>;
  onTargetChange: (value: string) => void;
  target: Accessor<Coordinate | null>;
  // Source (Point A)
  sourceInput: Accessor<string>;
  setSourceInput: (value: string) => void;
  source: Accessor<Coordinate | null>;
  setSource: (coord: Coordinate | null) => void;
  // Granularity
  granularity: Accessor<number>;
  setGranularity: (value: number) => void;
  // Color cap
  colorCap: Accessor<number>;
  setColorCap: (value: number) => void;
  // Color mode
  colorMode: Accessor<HeatmapColorMode>;
  setColorMode: (value: HeatmapColorMode) => void;
  // Click mode
  clickMode: Accessor<'target' | 'pointA' | 'pointB' | null>;
  toggleClickMode: (mode: 'target' | 'pointA' | 'pointB') => void;
  // Contour thresholds
  contourThresholds: Accessor<number[]>;
  setContourThresholds: (value: number[]) => void;
  // Contour resolution (number of sample points per contour)
  contourResolution: Accessor<number>;
  setContourResolution: (value: number) => void;
  // Stats from heatmap data
  heatmapStats: Accessor<{ minDist: number; maxDist: number; cellCount: number } | null>;
}

// Quarter circumference — the maximum distance a midpoint can ever be from A
const MAX_MIDPOINT_DIST_KM = 10007;

// Distance at which a contour ring reaches full red on the green→red ramp.
const CONTOUR_COLOR_CAP_KM = 10000;

/** Map a distance in km to a green→yellow→orange→red color (unit-independent). */
export function contourColorKm(km: number): string {
  return interpolateContourColor(Math.min(1, Math.max(0, km / CONTOUR_COLOR_CAP_KM)));
}

export function HeatmapMode(props: HeatmapModeProps) {
  const [autoContours, setAutoContours] = createSignal(false);
  const [contourInterval, setContourInterval] = createSignal(500); // km

  const cellCount = () => {
    const step = props.granularity();
    const latCells = Math.floor(180 / step);
    const lngCells = Math.floor(360 / step);
    return latCells * lngCells;
  };

  // Minimum achievable midpoint-to-target distance for this A-T pair
  const minAchievable = () => {
    const src = props.source();
    const tgt = props.target();
    if (!src || !tgt) return 0;
    const distAT = getDistance(src, tgt);
    return Math.max(0, distAT - MAX_MIDPOINT_DIST_KM);
  };

  // Auto-contour: when enabled, generate thresholds at regular intervals
  createEffect(
    on(
      () => [autoContours(), contourInterval(), minAchievable()] as const,
      ([auto, interval, minDist]) => {
        if (!auto) return;
        const thresholds: number[] = [];
        // Start from the first interval above minAchievable, go up to 20,000 km
        const start = Math.ceil(minDist / interval) * interval;
        for (let km = Math.max(start, interval); km <= 20000; km += interval) {
          thresholds.push(km);
        }
        props.setContourThresholds(thresholds);
      },
    ),
  );

  return (
    <>
      <TargetCard
        value={props.targetInput}
        onInput={props.onTargetChange}
        isPickMode={props.clickMode() === 'target'}
        onPickModeToggle={() => props.toggleClickMode('target')}
        storageKey="heatmap_target"
      />

      <Card title="Source (A)" collapsible storageKey="heatmap_source">
        <CoordinateInput
          value={props.sourceInput()}
          onInput={(val) => {
            props.setSourceInput(val);
            props.setSource(parseCoordinate(val));
          }}
          isPickMode={props.clickMode() === 'pointA'}
          onPickModeToggle={() => props.toggleClickMode('pointA')}
          pickModeActiveText="Click map to set source..."
          pickModeColor="blue"
        />
      </Card>

      <Card title="Granularity" collapsible storageKey="heatmap_granularity">
        <div class="space-y-2">
          <input
            type="range"
            min="0.5"
            max="20"
            step="0.5"
            value={props.granularity()}
            onChange={(e) => props.setGranularity(parseFloat(e.currentTarget.value))}
            class="w-full accent-accent-blue"
          />
          <div class="flex justify-between text-xs text-text-muted">
            <span>{props.granularity()}° per cell</span>
            <span>{cellCount().toLocaleString()} cells</span>
          </div>
          <Show when={cellCount() > 10000}>
            <div class="text-xs text-accent-orange">High cell count — may be slow to render</div>
          </Show>
        </div>
      </Card>

      <Card title="Color Scale" collapsible storageKey="heatmap_color_scale">
        <div class="space-y-3">
          {/* Mode toggle */}
          <div class="flex gap-1 p-0.5 bg-bg-tertiary rounded-lg">
            <button
              type="button"
              class={`flex-1 text-xs px-2 py-1.5 rounded-md transition-all ${
                props.colorMode() === 'gradient' ? 'bg-bg-secondary text-text-primary shadow-sm' : 'text-text-muted hover:text-text-secondary'
              }`}
              onClick={() => props.setColorMode('gradient')}
            >
              Gradient
            </button>
            <button
              type="button"
              class={`flex-1 text-xs px-2 py-1.5 rounded-md transition-all ${
                props.colorMode() === 'binary' ? 'bg-bg-secondary text-text-primary shadow-sm' : 'text-text-muted hover:text-text-secondary'
              }`}
              onClick={() => props.setColorMode('binary')}
            >
              Binary
            </button>
          </div>

          <div class="flex items-center gap-2">
            <span class="text-xs text-text-muted whitespace-nowrap">Full red at</span>
            <input
              type="range"
              min="1000"
              max="20000"
              step="500"
              value={props.colorCap()}
              onChange={(e) => props.setColorCap(parseInt(e.currentTarget.value))}
              class="flex-1 accent-accent-red"
            />
          </div>
          <div class="flex justify-between text-xs text-text-muted">
            <span>{formatDistance(1000)}</span>
            <span class="font-medium text-text-secondary">{formatDistance(props.colorCap())}</span>
            <span>{formatDistance(20000)}</span>
          </div>
          <div class="text-xs text-text-muted">
            {props.colorMode() === 'binary' ? 'Sharp cutoff: green below, red above' : 'Smooth gradient from green to red'}
          </div>
        </div>
      </Card>

      <Card title="Contour Lines" collapsible storageKey="heatmap_contours">
        <div class="space-y-3">
          <div class="text-xs text-text-muted">Distance rings where midpoint is exactly N {getDistanceUnitLabel()} from target</div>
          <Show when={minAchievable() > 0}>
            <div class="text-xs text-accent-orange">Minimum achievable: {formatDistance(minAchievable())} (A and T are far apart)</div>
          </Show>

          {/* Mode toggle: Manual presets vs Auto intervals */}
          <div class="flex gap-1 p-0.5 bg-bg-tertiary rounded-lg">
            <button
              type="button"
              class={`flex-1 text-xs px-2 py-1.5 rounded-md transition-all ${
                !autoContours() ? 'bg-bg-secondary text-text-primary shadow-sm' : 'text-text-muted hover:text-text-secondary'
              }`}
              onClick={() => {
                setAutoContours(false);
                props.setContourThresholds([]);
              }}
            >
              Manual
            </button>
            <button
              type="button"
              class={`flex-1 text-xs px-2 py-1.5 rounded-md transition-all ${
                autoContours() ? 'bg-bg-secondary text-text-primary shadow-sm' : 'text-text-muted hover:text-text-secondary'
              }`}
              onClick={() => setAutoContours(true)}
            >
              Auto
            </button>
          </div>

          {/* Manual: preset buttons */}
          <Show when={!autoContours()}>
            <div class="flex flex-wrap gap-1.5">
              <For each={ringPresets()}>
                {(preset) => {
                  const isActive = () => props.contourThresholds().includes(preset.km);
                  const isImpossible = () => preset.km < minAchievable();
                  const color = () => contourColorKm(preset.km);
                  return (
                    <button
                      type="button"
                      class={`text-xs px-2 py-1 rounded transition-all border ${
                        isImpossible()
                          ? 'border-white/5 text-text-muted/40 line-through cursor-not-allowed'
                          : isActive()
                            ? 'border-white/30 text-text-primary'
                            : 'border-white/10 text-text-muted hover:text-text-secondary hover:border-white/20'
                      }`}
                      style={isActive() && !isImpossible() ? { 'background-color': `${color()}30` } : {}}
                      disabled={isImpossible()}
                      onClick={() => {
                        if (isImpossible()) return;
                        const current = props.contourThresholds();
                        if (isActive()) {
                          props.setContourThresholds(current.filter((t) => t !== preset.km));
                        } else {
                          props.setContourThresholds([...current, preset.km].sort((a, b) => a - b));
                        }
                      }}
                    >
                      {preset.display.toLocaleString()} {getDistanceUnitLabel()}
                    </button>
                  );
                }}
              </For>
            </div>
          </Show>

          {/* Auto: interval selector */}
          <Show when={autoContours()}>
            <div class="space-y-2">
              <div class="text-xs text-text-muted">Interval</div>
              <div class="flex flex-wrap gap-1.5">
                <For each={intervalPresets()}>
                  {(opt) => (
                    <button
                      type="button"
                      class={`text-xs px-2 py-1 rounded transition-all border ${
                        Math.abs(contourInterval() - opt.km) < 0.01
                          ? 'border-white/30 text-text-primary bg-white/10'
                          : 'border-white/10 text-text-muted hover:text-text-secondary hover:border-white/20'
                      }`}
                      onClick={() => setContourInterval(opt.km)}
                    >
                      {opt.display.toLocaleString()} {getDistanceUnitLabel()}
                    </button>
                  )}
                </For>
              </div>
              <div class="text-xs text-text-muted">
                {props.contourThresholds().length} contour{props.contourThresholds().length !== 1 ? 's' : ''}
              </div>
            </div>
          </Show>

          {/* Resolution slider */}
          <Show when={props.contourThresholds().length > 0}>
            <div class="border-t border-white/10 pt-2 space-y-1">
              <div class="flex items-center justify-between">
                <span class="text-xs text-text-muted">Resolution</span>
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
                <span>Fast</span>
                <span>Smooth</span>
              </div>
            </div>
          </Show>
        </div>
      </Card>

      <Show when={props.heatmapStats()}>
        {(stats) => (
          <Card title="Legend" collapsible storageKey="heatmap_legend">
            <div class="space-y-2">
              {/* Color bar */}
              <div
                class="h-4 rounded"
                style={{
                  background:
                    props.colorMode() === 'binary'
                      ? 'linear-gradient(to right, #22c55e 50%, #ef4444 50%)'
                      : 'linear-gradient(to right, #22c55e, #eab308, #f97316, #ef4444)',
                }}
              />
              <div class="flex justify-between text-xs text-text-muted">
                <span>{formatDistance(stats().minDist)}</span>
                <span>{formatDistance(Math.min(props.colorCap(), stats().maxDist))}</span>
              </div>
              <div class="text-xs text-text-muted">Midpoint distance to target</div>
              {/* Contour legend */}
              <Show when={props.contourThresholds().length > 0}>
                <div class="border-t border-white/10 pt-2 mt-2 space-y-1">
                  <For each={props.contourThresholds()}>
                    {(km) => (
                      <div class="flex items-center gap-2 text-xs">
                        <div class="w-4 h-0.5 rounded" style={{ 'background-color': contourColorKm(km) }} />
                        <span class="text-text-muted">{formatDistance(km)} contour</span>
                      </div>
                    )}
                  </For>
                </div>
              </Show>
            </div>
          </Card>
        )}
      </Show>
    </>
  );
}

/** Interpolate a color along the green→yellow→orange→red gradient (t ∈ [0, 1]) */
function interpolateContourColor(t: number): string {
  const clamp = Math.max(0, Math.min(1, t));
  // 4-stop gradient: green, yellow, orange, red
  const stops = [
    [0x22, 0xc5, 0x5e], // #22c55e
    [0xea, 0xb3, 0x08], // #eab308
    [0xf9, 0x73, 0x16], // #f97316
    [0xef, 0x44, 0x44], // #ef4444
  ];
  const scaled = clamp * (stops.length - 1);
  const i = Math.min(Math.floor(scaled), stops.length - 2);
  const f = scaled - i;
  const r = Math.round(stops[i][0] + f * (stops[i + 1][0] - stops[i][0]));
  const g = Math.round(stops[i][1] + f * (stops[i + 1][1] - stops[i][1]));
  const b = Math.round(stops[i][2] + f * (stops[i + 1][2] - stops[i][2]));
  return `#${r.toString(16).padStart(2, '0')}${g.toString(16).padStart(2, '0')}${b.toString(16).padStart(2, '0')}`;
}

/**
 * Generate contour lines: for each threshold N, trace the locus of B
 * where midpoint(A, B) is exactly N km from target T.
 *
 * Uses pure ECEF vector math — no bearing lookups needed.
 * Key identity: if midpoint(A, B) = M, then B = 2(A·M)M − A
 *
 * For each sweep angle α, M is computed directly on the small circle
 * around T using the local north/east frame, then B follows from
 * a single dot product and vector subtraction.
 */
const EARTH_RADIUS_KM = 6371;
const DEG_TO_RAD = Math.PI / 180;
const RAD_TO_DEG = 180 / Math.PI;
// Quarter circumference — beyond this, the doubled geodesic wraps past A's antipode
const MAX_AM_ANGULAR = 10007 / EARTH_RADIUS_KM; // ≈ π/2

export function generateContourLines(source: Coordinate, target: Coordinate, thresholds: number[], numPoints = 360): GeoJSON.FeatureCollection {
  const features: GeoJSON.Feature[] = [];

  // Precompute A (source) as ECEF unit vector
  const φA = source.lat * DEG_TO_RAD;
  const λA = source.lng * DEG_TO_RAD;
  const cosφA = Math.cos(φA);
  const ax = cosφA * Math.cos(λA);
  const ay = cosφA * Math.sin(λA);
  const az = Math.sin(φA);

  // Precompute T (target) as ECEF unit vector + local frame
  const φT = target.lat * DEG_TO_RAD;
  const λT = target.lng * DEG_TO_RAD;
  const cosφT = Math.cos(φT);
  const sinφT = Math.sin(φT);
  const cosλT = Math.cos(λT);
  const sinλT = Math.sin(λT);

  const tx = cosφT * cosλT;
  const ty = cosφT * sinλT;
  const tz = sinφT;

  // North unit vector at T (direction of increasing latitude)
  const nx = -sinφT * cosλT;
  const ny = -sinφT * sinλT;
  const nz = cosφT;

  // East unit vector at T (direction of increasing longitude)
  const ex = -sinλT;
  const ey = cosλT;
  // ez = 0

  const angleStep = (2 * Math.PI) / numPoints;

  for (let ti = 0; ti < thresholds.length; ti++) {
    const threshold = thresholds[ti];
    const color = contourColorKm(threshold);
    const label = formatDistance(threshold);

    // Angular radius of the small circle around T
    const δ = threshold / EARTH_RADIUS_KM;
    const cosδ = Math.cos(δ);
    const sinδ = Math.sin(δ);

    const segments: [number, number][][] = [];
    let currentSegment: [number, number][] = [];
    let hadAntipodalBreak = false;

    for (let i = 0; i <= numPoints; i++) {
      const α = i * angleStep;
      const cosα = Math.cos(α);
      const sinα = Math.sin(α);

      // M = cos(δ)·T + sin(δ)·(cos(α)·N + sin(α)·E)
      const dx = cosα * nx + sinα * ex;
      const dy = cosα * ny + sinα * ey;
      const dz = cosα * nz; // + sinα * 0
      const mx = cosδ * tx + sinδ * dx;
      const my = cosδ * ty + sinδ * dy;
      const mz = cosδ * tz + sinδ * dz;

      // dot = A · M = cos(angular distance A↔M)
      const dot = ax * mx + ay * my + az * mz;

      // Skip if M is past quarter-circumference from A
      if (dot < Math.cos(MAX_AM_ANGULAR)) {
        if (currentSegment.length >= 2) segments.push(currentSegment);
        currentSegment = [];
        hadAntipodalBreak = true;
        continue;
      }

      // B = 2(A·M)·M − A  (the doubling map — no bearings needed!)
      const k = 2 * dot;
      const bx = k * mx - ax;
      const by = k * my - ay;
      const bz = k * mz - az;

      const bLat = Math.asin(Math.max(-1, Math.min(1, bz))) * RAD_TO_DEG;
      const bLng = Math.atan2(by, bx) * RAD_TO_DEG;

      // Break if consecutive B points jump too far in longitude
      if (currentSegment.length > 0) {
        const prev = currentSegment[currentSegment.length - 1];
        let dLng = Math.abs(bLng - prev[0]);
        if (dLng > 180) dLng = 360 - dLng;
        if (dLng > 90) {
          if (currentSegment.length >= 2) segments.push(currentSegment);
          currentSegment = [];
        }
      }

      currentSegment.push([bLng, bLat]);
    }

    if (currentSegment.length >= 2) {
      segments.push(currentSegment);
    }

    // For a complete closed loop (no antipodal break), ensure the curve closes
    if (!hadAntipodalBreak && segments.length === 1 && segments[0].length >= 3) {
      segments[0].push(segments[0][0]);
    }

    // Split each segment at antimeridian crossings, then emit features
    for (const segment of segments) {
      const splitSegments = splitAtAntimeridian(segment);
      for (const s of splitSegments) {
        if (s.length < 2) continue;
        features.push({
          type: 'Feature',
          geometry: { type: 'LineString', coordinates: s },
          properties: { threshold, color, label },
        });
      }
    }
  }

  return { type: 'FeatureCollection', features };
}

/**
 * Unwrap longitudes to be continuous (no >180° jumps), then split
 * the smooth curve at every ±180° boundary and normalize back.
 * This avoids jagged artifacts when the curve runs near the antimeridian.
 */
function splitAtAntimeridian(points: [number, number][]): [number, number][][] {
  if (points.length < 2) return [points];

  // Step 1: Unwrap longitudes to be continuous
  const unwrapped: [number, number][] = [[points[0][0], points[0][1]]];
  let offset = 0;
  for (let i = 1; i < points.length; i++) {
    const prevLng = unwrapped[i - 1][0];
    let currLng = points[i][0] + offset;
    while (currLng - prevLng > 180) {
      currLng -= 360;
      offset -= 360;
    }
    while (currLng - prevLng < -180) {
      currLng += 360;
      offset += 360;
    }
    unwrapped.push([currLng, points[i][1]]);
  }

  // Step 2: Split at every ±180° boundary in unwrapped space
  // Boundaries are at ..., -540, -180, 180, 540, ... i.e. (2k+1)*180 for integer k
  const segments: [number, number][][] = [];
  let currentSegment: [number, number][] = [unwrapped[0]];

  for (let i = 1; i < unwrapped.length; i++) {
    const prevLng = unwrapped[i - 1][0];
    const currLng = unwrapped[i][0];
    const prevLat = unwrapped[i - 1][1];
    const currLat = unwrapped[i][1];

    // Find all ±180 boundaries between prevLng and currLng
    // Boundaries: n * 360 - 180 and n * 360 + 180 for all integers n
    // Equivalently: all odd multiples of 180
    const lo = Math.min(prevLng, currLng);
    const hi = Math.max(prevLng, currLng);

    // Find the first odd multiple of 180 strictly inside (lo, hi)
    // Odd multiples of 180: ..., -540, -180, 180, 540, ...
    // = (2k+1)*180. Smallest k where (2k+1)*180 > lo: k > lo/180 - 1)/2
    const kMin = Math.ceil((lo / 180 - 1) / 2);
    const boundary = (2 * kMin + 1) * 180;

    if (boundary > lo + 0.0001 && boundary < hi - 0.0001) {
      // Interpolate crossing
      const t = (boundary - prevLng) / (currLng - prevLng);
      const crossLat = prevLat + t * (currLat - prevLat);

      // End current segment at the boundary (will be normalized to ±180)
      currentSegment.push([boundary, crossLat]);
      segments.push(currentSegment);

      // Start new segment — the crossing point on the other side is just
      // boundary ± 360, but we don't need to figure that out here.
      // We just continue in unwrapped space and normalize everything at the end.
      currentSegment = [[boundary, crossLat]];
    }

    currentSegment.push([currLng, currLat]);
  }

  if (currentSegment.length > 0) {
    segments.push(currentSegment);
  }

  // Step 3: Normalize each segment's longitudes to [-180, 180]
  // All points in a segment are on the same side of the antimeridian,
  // so we can use the segment's midpoint to determine the correct 360° wrap.
  return segments.map((seg) => {
    if (seg.length === 0) return seg;
    // Use the middle point's longitude to determine which 360° interval to use
    const midIdx = Math.floor(seg.length / 2);
    const refLng = seg[midIdx][0];
    // How many full 360° rotations to subtract to get refLng into [-180, 180]
    const shift = Math.round(refLng / 360) * 360;
    return seg.map(([lng, lat]) => {
      let normLng = lng - shift;
      // Clamp to [-180, 180] for boundary points
      if (normLng < -180) normLng = -180;
      if (normLng > 180) normLng = 180;
      return [normLng, lat] as [number, number];
    });
  });
}

/** Generate heatmap grid GeoJSON */
export function generateHeatmapGrid(
  source: Coordinate,
  target: Coordinate,
  stepDeg: number,
): { geojson: GeoJSON.FeatureCollection; minDist: number; maxDist: number } {
  const features: GeoJSON.Feature[] = [];
  let minDist = Infinity;
  let maxDist = -Infinity;

  const halfStep = stepDeg / 2;

  for (let lat = -90; lat + stepDeg <= 90; lat += stepDeg) {
    for (let lng = -180; lng + stepDeg <= 180; lng += stepDeg) {
      const centerLat = lat + halfStep;
      const centerLng = lng + halfStep;

      const midpoint = getMidpoint(source, { lat: centerLat, lng: centerLng });
      const distance = getDistance(midpoint, target);

      if (distance < minDist) minDist = distance;
      if (distance > maxDist) maxDist = distance;

      features.push({
        type: 'Feature',
        geometry: {
          type: 'Polygon',
          coordinates: [
            [
              [lng, lat],
              [lng + stepDeg, lat],
              [lng + stepDeg, lat + stepDeg],
              [lng, lat + stepDeg],
              [lng, lat], // close ring
            ],
          ],
        },
        properties: {
          distance,
        },
      });
    }
  }

  return {
    geojson: { type: 'FeatureCollection', features },
    minDist,
    maxDist,
  };
}
