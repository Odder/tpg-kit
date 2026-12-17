// "Crossed paths within N metres" — the knob the whole graph hangs off. A
// log-scale slider (5 m … 10 km) plus a few presets, and a live summary of the
// network it produces. The threshold is kept in metres; the slider's steps and
// the presets are round in the reader's unit. (Who counts as a player lives in PlayersCard.)

import { For, Show } from 'solid-js';
import { Card } from '@tpg-kit/ui';
import { convertDistance, type DistanceUnit, distanceUnit, formatDistance, getSmallDistanceUnit, kmFromDisplay } from '@tpg-kit/shell/settings';
import { MAX_WITHIN, MIN_WITHIN, toCm, useConnections } from './state';

/** The presets in each unit: in its sub-unit (m, ft), then in the unit itself. */
const PRESETS: Record<DistanceUnit, { small: number[]; main: number[] }> = {
  km: { small: [10, 50, 100, 500], main: [1, 5] },
  miles: { small: [30, 150, 300, 1000], main: [1, 3] },
  smoots: { small: [], main: [10, 30, 100, 300, 1000, 3000] },
};
/** Metres in one of the sub-unit, and in one of the unit. */
const smallM = () => 1000 / getSmallDistanceUnit().perKm;
const mainM = () => kmFromDisplay(1) * 1000;
/** The presets in the reader's unit, in metres. */
const presets = () => {
  const { small, main } = PRESETS[distanceUnit()];
  return [...small.map((v) => toCm(v * smallM())), ...main.map((v) => toCm(v * mainM()))];
};
/** About how far apart the islands join the continent. */
export const joiningWithin = () => presets()[3];

const STEPS = 1000;
const span = Math.log(MAX_WITHIN / MIN_WITHIN);

const toSlider = (m: number) => Math.round((Math.log(m / MIN_WITHIN) / span) * STEPS);
/** Slider position → metres, rounded to two significant figures of the reader's unit (whole ones, of the sub-unit). */
function fromSlider(t: number): number {
  const m = MIN_WITHIN * Math.exp((t / STEPS) * span);
  const short = m < mainM();
  const one = short ? smallM() : mainM();
  const figure = Math.floor(Math.log10(m / one)) - 1;
  const mag = 10 ** (short ? Math.max(0, figure) : figure);
  return Math.round(m / one / mag) * mag * one;
}

/** A distance in metres, in the reader's unit: whole metres or feet, then a decimal under ten km or miles if it has one. */
export function formatMeters(m: number): string {
  const value = convertDistance(m / 1000);
  return formatDistance(m / 1000, { decimals: value < 10 && Math.round(value * 10) % 10 ? 1 : 0 });
}

export function WithinCard() {
  const c = useConnections();
  const g = () => c.graph();
  const players = () => c.people()?.count ?? 0;

  return (
    <Card title="Crossed paths within">
      <div class="flex items-baseline justify-between">
        <div class="text-2xl font-semibold text-text-primary tabular-nums">{formatMeters(c.within())}</div>
        <Show when={c.building()}>
          <span class="text-[11px] text-text-muted animate-pulse">linking…</span>
        </Show>
      </div>
      <input
        type="range"
        min={0}
        max={STEPS}
        value={toSlider(c.within())}
        onInput={e => c.setWithin(fromSlider(Number(e.currentTarget.value)))}
        class="w-full mt-2 accent-accent-purple"
        aria-label="Distance at which two players count as having met"
      />
      <div class="flex flex-wrap gap-1 mt-1.5">
        <For each={presets()}>
          {m => (
            <button
              class={`px-2 py-0.5 rounded-md text-[11px] transition-colors ${
                c.within() === m
                  ? 'bg-accent-purple/25 text-text-primary'
                  : 'bg-bg-tertiary/60 text-text-secondary hover:text-text-primary'
              }`}
              onClick={() => c.setWithin(m)}
            >
              {formatMeters(m)}
            </button>
          )}
        </For>
      </div>
      <p class="text-[11px] text-text-muted mt-2 leading-relaxed">
        Two players have met when they've each submitted a guess within {formatMeters(c.within())} of the same spot.
      </p>
      <Show when={g()}>
        {gr => (
          <div class="mt-2 pt-2 border-t border-white/5 text-[11px] text-text-secondary leading-relaxed">
            <span class="text-text-primary font-medium">{gr().sizes[0]?.toLocaleString('en-US')}</span> of{' '}
            {players().toLocaleString('en-US')} players on the main continent ·{' '}
            {gr().edges.toLocaleString('en-US')} links ·{' '}
            <span class="text-text-muted">built in {Math.max(1, Math.round(gr().ms))} ms</span>
          </div>
        )}
      </Show>
      <Show when={c.error()}>
        <p class="text-[11px] text-accent-red mt-2">{c.error()}</p>
      </Show>
    </Card>
  );
}
