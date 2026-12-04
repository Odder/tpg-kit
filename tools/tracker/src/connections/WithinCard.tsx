// "Crossed paths within N metres" — the knob the whole graph hangs off. A
// log-scale slider (5 m … 10 km) plus a few presets, and a live summary of the
// network it produces. (Who counts as a player lives in PlayersCard.)

import { For, Show } from 'solid-js';
import { Card } from '@tpg-kit/ui';
import { MAX_WITHIN, MIN_WITHIN, useConnections } from './state';

const PRESETS = [10, 50, 100, 500, 1000, 5000];
const STEPS = 1000;
const span = Math.log(MAX_WITHIN / MIN_WITHIN);

const toSlider = (m: number) => Math.round((Math.log(m / MIN_WITHIN) / span) * STEPS);
/** Slider position → metres, rounded to two significant figures. */
function fromSlider(t: number): number {
  const m = MIN_WITHIN * Math.exp((t / STEPS) * span);
  const mag = 10 ** Math.max(0, Math.floor(Math.log10(m)) - 1);
  return Math.round(m / mag) * mag;
}

export const formatMeters = (m: number) =>
  m < 1000 ? `${Math.round(m)} m` : `${(m / 1000).toFixed(m < 10000 && m % 1000 ? 1 : 0)} km`;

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
        <For each={PRESETS}>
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
            <span class="text-text-primary font-medium">{gr().sizes[0]?.toLocaleString()}</span> of{' '}
            {players().toLocaleString()} players on the main continent ·{' '}
            {gr().edges.toLocaleString()} links ·{' '}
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
