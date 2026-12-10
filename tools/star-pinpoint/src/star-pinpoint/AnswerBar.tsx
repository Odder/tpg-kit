/**
 * The answer, full width under the photo and map: where, how sure, what each
 * clue achieved on its own, and whether the clues agree with each other.
 */

import { createMemo, For, Show } from 'solid-js';
import type { FixResult, ClueSource, FixContribution } from '@tpg-kit/sky';
import type { AnalyzeResponse } from '@tpg-kit/sky';
import type { Coordinate } from '@tpg-kit/base';
import { formatKm, formatLatLng, TO_95 } from './format';

interface Props {
  hasPhoto: boolean;
  analysis: AnalyzeResponse | null;
  analysisError: string | null;
  fix: FixResult | null;
  fixing: boolean;
  timeKnown: boolean;
  zoneKnown: boolean;
  accelAvailable: boolean;
  hasVerticals: boolean;
  hasHorizon: boolean;
  exifGps: Coordinate | null;
}

const CLUE_LABEL: Record<ClueSource, string> = {
  refraction: 'Stars alone',
  accelerometer: 'Tilt sensor',
  manual: 'Your tilt',
  level: 'Held level',
  verticals: 'Verticals',
  horizon: 'Sea horizon',
};

/** What a clue pins down on its own, in words: a radius, a line's width, or nothing. */
const reach = (c: FixContribution): string =>
  c.sigmaKm !== null ? `±${formatKm(c.sigmaKm * TO_95)}` : c.lineKm !== null ? `a line ±${formatKm(c.lineKm * TO_95)}` : "can't tell";

function haversineKm(a: Coordinate, b: Coordinate): number {
  const r = Math.PI / 180;
  const h = Math.sin(((b.lat - a.lat) * r) / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(((b.lng - a.lng) * r) / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.min(1, Math.sqrt(h)));
}

const medianOf = (v: number[]) => {
  const s = v.slice().sort((a, b) => a - b);
  return s.length ? s[s.length >> 1] : 0;
};

/** Distance from p to a path of great-circle segments, km. */
function kmFromPath(p: Coordinate, path: Coordinate[]): number {
  const r = Math.PI / 180;
  const vec = (q: Coordinate) => [Math.cos(q.lat * r) * Math.cos(q.lng * r), Math.cos(q.lat * r) * Math.sin(q.lng * r), Math.sin(q.lat * r)];
  const dot = (a: number[], b: number[]) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const P = vec(p);
  let best = Infinity;
  for (let i = 0; i < path.length; i++) {
    best = Math.min(best, haversineKm(p, path[i]));
    if (i + 1 >= path.length) continue;
    const A = vec(path[i]),
      B = vec(path[i + 1]);
    const n = [A[1] * B[2] - A[2] * B[1], A[2] * B[0] - A[0] * B[2], A[0] * B[1] - A[1] * B[0]];
    const nl = Math.hypot(n[0], n[1], n[2]);
    if (!nl) continue;
    // Foot of the perpendicular must fall between A and B.
    const foot = P.map((v, k) => v - (dot(P, n) / (nl * nl)) * n[k]);
    const cross = (a: number[], b: number[]) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
    if (dot(cross(A, foot), n) >= 0 && dot(cross(foot, B), n) >= 0) best = Math.min(best, 6371 * Math.abs(Math.asin(dot(P, n) / nl)));
  }
  return best;
}

export function AnswerBar(props: Props) {
  const r95 = createMemo(() => (props.fix ? props.fix.sigmaMajorKm * TO_95 : 0));
  const disagreements = createMemo(() => (props.fix?.agreement ?? []).filter((a) => a.offsetDeg > 3 * a.sigmaDeg + 0.05));
  const noVerticalClue = () => !props.accelAvailable && !props.hasVerticals && !props.hasHorizon;
  /** The analysis once the sky is recognised: its plate, and how many dots it was found among. */
  const solved = createMemo(() => {
    const a = props.analysis;
    return a?.plate ? { plate: a.plate, dots: a.detections.length } : null;
  });
  /** How far the photo's GPS tag is from a placed answer, or from a line answer's line (for reference only). */
  const gpsGap = createMemo(() => {
    const f = props.fix,
      gps = props.exifGps;
    if (!f || !gps) return null;
    if (f.quality === 'fix' || f.quality === 'weak') return { km: haversineKm(gps, f), fromLine: false };
    if (f.quality === 'line' && f.line) return { km: kmFromPath(gps, f.line.path), fromLine: true };
    return null;
  });

  return (
    <Show when={props.hasPhoto}>
      <div class="bg-bg-secondary border-t border-white/10 px-4 py-2.5 text-sm space-y-1.5">
        <Show when={props.analysisError}>
          <div class="text-accent-red">{props.analysisError}</div>
        </Show>

        <Show when={props.analysis?.plate && !props.fix && props.fixing}>
          <div class="text-text-secondary animate-pulse">Working out where you were…</div>
        </Show>

        <Show when={props.fix}>
          {(f) => (
            <div class="flex flex-wrap items-baseline gap-x-4 gap-y-1">
              <Show
                when={f().quality !== 'none' && f().quality !== 'line'}
                fallback={
                  <Show
                    when={f().quality === 'line' && f().line}
                    fallback={
                      <div class="text-accent-orange font-medium">
                        The stars alone can't place you — they were too high in the sky for the air's bending to show.{' '}
                        <span class="text-text-secondary font-normal">
                          {noVerticalClue() ? 'Draw a vertical edge, or mark a sea horizon, and I can.' : 'Add another clue.'}
                        </span>
                      </div>
                    }
                  >
                    {(line) => (
                      <div class="flex flex-wrap items-baseline gap-x-2">
                        <span class="text-lg font-semibold text-accent-orange">
                          {props.timeKnown ? 'Somewhere along the line on the map' : 'Somewhere along a line'}
                        </span>
                        <span class="text-text-secondary">±{formatKm(medianOf(line().halfWidthKm))} across</span>
                        <span class="text-xs text-text-muted">
                          (95 %{f().agreement.some((a) => a.source === 'level') ? ', assuming you held the phone level' : ''})
                        </span>
                        <span class="text-text-secondary">— a vertical edge, the sea horizon or your tilt would say where along it.</span>
                      </div>
                    )}
                  </Show>
                }
              >
                <Show
                  when={props.timeKnown}
                  fallback={
                    <div class="flex items-baseline gap-2">
                      <span class="text-lg font-semibold text-text-primary">
                        Latitude {Math.abs(f().lat).toFixed(2)}°{f().lat >= 0 ? 'N' : 'S'}
                      </span>
                      <span class="text-text-secondary">± {formatKm(TO_95 * Math.sqrt(f().covKm[0][0]))}</span>
                      <span class="text-xs text-text-muted">(95 %)</span>
                    </div>
                  }
                >
                  <div class="flex items-baseline gap-2">
                    <span class={`text-lg font-semibold ${f().quality === 'fix' ? 'text-text-primary' : 'text-accent-orange'}`}>
                      {f().quality === 'fix' ? 'Within' : 'Roughly within'} {formatKm(r95())}
                    </span>
                    <span class="text-text-secondary">of</span>
                    <button
                      class="font-mono text-text-primary hover:text-accent-blue"
                      title="Copy coordinates"
                      onClick={() => void navigator.clipboard?.writeText(`${f().lat.toFixed(5)}, ${f().lng.toFixed(5)}`)}
                    >
                      {formatLatLng(f().lat, f().lng)}
                    </button>
                    <span class="text-xs text-text-muted">(95 %)</span>
                  </div>
                </Show>
              </Show>

              <Show when={!props.timeKnown}>
                <span class="text-xs text-accent-orange">No time in the photo — set it and I can give you the longitude too.</span>
              </Show>
              <Show when={props.timeKnown && !props.zoneKnown && (f().quality === 'fix' || f().quality === 'weak')}>
                <span class="text-xs text-accent-orange">Time zone unknown — the orange tags on the map show the answer for every other zone.</span>
              </Show>
            </div>
          )}
        </Show>

        <Show when={props.fix}>
          {(f) => (
            <div class="flex flex-wrap items-center gap-1.5 text-xs">
              <span class="text-text-muted mr-1">Each clue on its own:</span>
              {/* Every solve makes these anew: a chip is kept by its clue. */}
              <For each={f().contributions} keyed={(c) => c.source}>
                {(c) => (
                  <span
                    class="px-2 py-0.5 rounded-full border border-white/10 bg-bg-tertiary text-text-secondary"
                    title={
                      c().source === 'refraction'
                        ? 'From how the air lifts stars near the horizon'
                        : c().source === 'level'
                          ? "Assuming the picture's long edge was level — switch it off in the toolbar if you tilted the phone on purpose"
                          : undefined
                    }
                  >
                    {CLUE_LABEL[c().source]} {reach(c())}
                  </span>
                )}
              </For>
              <Show when={disagreements().length}>
                <For each={disagreements()} keyed={(d) => d.source}>
                  {(d) => (
                    <span class="px-2 py-0.5 rounded-full border border-accent-orange/40 bg-accent-orange/10 text-accent-orange">
                      {CLUE_LABEL[d().source]} is {d().offsetDeg.toFixed(1)}° off the rest
                      {
                        {
                          accelerometer: ' — was the phone moving?',
                          manual: ' — try nudging it, or loosen how sure you are',
                          level: ' — did you tilt the phone on purpose? Switch "Held level" off',
                          verticals: ' — is one of them leaning?',
                          horizon: ' — is that really the sea horizon?',
                        }[d().source]
                      }
                    </span>
                  )}
                </For>
              </Show>
            </div>
          )}
        </Show>

        <Show when={solved()}>
          {(s) => (
            <div class="text-[11px] text-text-muted flex flex-wrap gap-x-3">
              <span>
                {s().plate.matched} stars recognised (to mag {s().plate.depthMag.toFixed(1)}) out of {s().dots} dots
              </span>
              <span>fit {(props.fix?.rmsPx ?? s().plate.rmsPx).toFixed(2)} px rms</span>
              <Show when={props.fix}>{(f) => <span>air refraction ×{f().kappa.toFixed(2)}</span>}</Show>
              <Show when={props.fix && props.fix.warpPx >= 0.1 && props.fix}>
                {(f) => (
                  <span title="Smooth distortion the phone's processing left in the picture (frame merging, lens correction) — measured from the stars and allowed for, so it isn't mistaken for the air's bending">
                    image wobble {f().warpPx.toFixed(1)} px
                  </span>
                )}
              </Show>
              <Show when={!gpsGap()?.fromLine && gpsGap()}>
                {(gap) => <span>The photo's GPS tag is {formatKm(gap().km)} away — shown for reference only, never used</span>}
              </Show>
              <Show when={gpsGap()?.fromLine && gpsGap()}>
                {(gap) => <span>The photo's GPS tag is {formatKm(gap().km)} from the line — shown for reference only, never used</span>}
              </Show>
            </div>
          )}
        </Show>
      </div>
    </Show>
  );
}
