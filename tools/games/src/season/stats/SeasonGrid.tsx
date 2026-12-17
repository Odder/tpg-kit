// The whole season on one screen: every player (by final place) × every round,
// each cell shaded on one blue ramp by the metric picked, with gold for finds
// and 5Ks and a red ring on the round someone went out.

import { createMemo, createSignal, For, Show } from 'solid-js';
import { FlagName } from '@tpg-kit/ui';
import { convertDistance, formatDistance, getDistanceUnitLabel } from '@tpg-kit/shell/settings';
import { ordinal } from '@tpg-kit/format';
import { toCsv } from '@tpg-kit/import';
import { downloadFile } from '@tpg-kit/browser';
import { continentColor, fmtHours } from '@tpg-kit/board';
import { DISTANCE_BANDS, seasonGrid, type GridCell, type GridMetric } from '@tpg-kit/board';
import type { SeasonFile } from '@tpg-kit/board';
import { FINDER_COLOR } from '../state';
import { SectionHead, type StatsLinks } from './cells';

/** Lightest = best (or latest, for Posted); one hue so it reads as more/less. Text contrast ≥ 5:1 on every step. */
export const RAMP: { bg: string; fg: string }[] = [
  { bg: '#93c5fd', fg: '#0b1020' },
  { bg: '#3b82f6', fg: '#0b1020' },
  { bg: '#1d4ed8', fg: '#e0e7ff' },
  { bg: '#1e3a8a', fg: '#c7d2fe' },
  { bg: '#1c2550', fg: '#94a3b8' },
];

/** A distance band's edge in the reader's unit, without its label. */
const edge = (km: number) => Math.round(convertDistance(km)).toLocaleString('en-US');

const METRICS: { id: GridMetric; label: string; legend: [string, string]; about: string }[] = [
  {
    id: 'place',
    label: 'Placement',
    legend: ['top of the field', 'bottom'],
    about: "Each cell is a player's place in that round, shaded against everyone still in.",
  },
  {
    id: 'distance',
    label: 'Distance',
    get legend(): [string, string] {
      const unit = getDistanceUnitLabel();
      return [`within ${edge(DISTANCE_BANDS[0])} ${unit}`, `over ${edge(DISTANCE_BANDS[DISTANCE_BANDS.length - 1])} ${unit}`];
    },
    get about() {
      return `How far the counted submission was: within ${DISTANCE_BANDS.map(edge).join(', ')} ${getDistanceUnitLabel()}, or farther.`;
    },
  },
  {
    id: 'race',
    label: '3-round race',
    legend: ['leading', 'last'],
    about: 'Their average placement over the round and the two before it, the number the cut used. The cell shows the average.',
  },
  { id: 'posted', label: 'Posted', legend: ['right at the close', 'right after it opened'], about: 'When in the round their counted post went up.' },
];

const TOP = 20;
const CELL = 21;

export function SeasonGrid(props: { season: SeasonFile; links: StatsLinks; stem: string }) {
  const [metric, setMetric] = createSignal<GridMetric>('place');
  const [everyone, setEveryone] = createSignal(false);
  const grid = createMemo(() => seasonGrid(props.season, metric()));
  const rows = () => (everyone() ? grid() : grid().slice(0, TOP));
  const m = () => METRICS.find((x) => x.id === metric())!;
  const rounds = () => props.season.rounds;

  const cellStyle = (c: GridCell) => {
    const base = { width: `${CELL}px`, height: `${CELL}px` };
    if (!c.played) return base;
    if (c.fiveK) return { ...base, background: FINDER_COLOR, color: '#1a1406', 'font-weight': 700, 'font-size': '8px' };
    const step = c.level != null ? RAMP[c.level] : null;
    return {
      ...base,
      background: step?.bg ?? 'rgba(255,255,255,0.06)',
      color: step?.fg ?? '#94a3b8',
      ...(c.out ? { 'box-shadow': 'inset 0 0 0 2px #ef4444' } : {}),
    };
  };

  const cellTitle = (name: string, c: GridCell) => {
    const round = rounds().find((r) => r.n === c.n)!;
    if (!c.played) return undefined;
    const r = c.result!;
    const bits = [`${name} · R${c.n} ${round.label}`, `${ordinal(r.rank!)} of ${round.alive}`];
    if (r.fiveK) bits.push('5K');
    else if (r.km != null) bits.push(formatDistance(r.km, { decimals: 0 }));
    if (r.found) bits.push(`found it (${ordinal(r.found)})`);
    if (r.h != null && round.hours != null) bits.push(`posted ${fmtHours(Math.max(0, round.hours - r.h))} before close`);
    if (metric() === 'race' && c.value != null) bits.push(`3-round average ${c.value.toFixed(2)}`);
    if (c.out) bits.push('went out');
    return bits.join(' · ');
  };

  const exportCsv = () => {
    const value = (c: GridCell): string => {
      if (!c.played) return '';
      if (metric() === 'distance' && c.fiveK) return '5K';
      return c.value == null ? '' : String(Math.round(c.value * 1000) / 1000);
    };
    const headers = ['place', 'player', ...rounds().map((r) => `R${r.n}`)];
    const cols = [
      grid().map((row) => String(row.player.place ?? '')),
      grid().map((row) => row.player.name),
      ...rounds().map((_, i) => grid().map((row) => value(row.cells[i]))),
    ];
    const unit = { place: 'rank', distance: 'km', race: 'race-avg', posted: 'hours-before-close' }[metric()];
    downloadFile(toCsv(headers, cols), `${props.stem}-grid-${unit}.csv`, 'text/csv;charset=utf-8');
  };

  return (
    <div class="space-y-5">
      <SectionHead title="The whole season">
        Every player against every round, best finisher at the top. A name opens their game log; a round number opens it on the map.
      </SectionHead>

      <div class="flex flex-wrap items-center gap-3">
        <div role="radiogroup" aria-label="Shade cells by" class="flex flex-wrap gap-1 p-1 rounded-lg bg-white/5 text-sm">
          <For each={METRICS}>
            {(x) => (
              <button
                type="button"
                role="radio"
                aria-checked={metric() === x.id ? 'true' : 'false'}
                onClick={() => setMetric(x.id)}
                class={`h-8 px-3 rounded-md transition-colors ${metric() === x.id ? 'bg-accent-yellow/20 text-yellow-100 font-semibold' : 'text-text-secondary hover:text-text-primary'}`}
              >
                {x.label}
              </button>
            )}
          </For>
        </div>
        <label class="flex items-center gap-2 text-xs text-text-secondary">
          Rows
          <select
            value={everyone() ? 'all' : 'top'}
            onChange={(e) => setEveryone(e.currentTarget.value === 'all')}
            class="h-8 rounded-lg border border-white/10 bg-bg-secondary px-2 text-xs text-text-primary"
          >
            <option value="top">Top {TOP}</option>
            <option value="all">Everyone ({props.season.players.length})</option>
          </select>
        </label>
        <button
          type="button"
          onClick={exportCsv}
          title="Download the grid as numbers: every player × every round"
          class="ml-auto inline-flex items-center gap-1.5 h-8 px-3 rounded-lg border border-white/10 text-xs text-text-secondary hover:text-text-primary hover:border-white/20"
        >
          <svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24" aria-hidden="true">
            <path stroke-linecap="round" stroke-linejoin="round" d="M12 4v11m0 0l-4-4m4 4l4-4M5 19h14" />
          </svg>
          CSV
        </button>
      </div>
      <p class="text-xs text-text-secondary -mt-2">{m().about}</p>

      <div class="overflow-auto max-h-[75vh] rounded-xl border border-white/[0.06] bg-[#0c0c16]">
        <table class="border-separate font-mono tabular-nums" style={{ 'border-spacing': '2px' }}>
          <thead>
            <tr>
              <th scope="col" class="sticky top-0 left-0 z-30 bg-[#0c0c16] p-0 text-[9px] font-medium text-text-muted">
                <div class="w-8 pr-1.5 text-right">#</div>
              </th>
              <th
                scope="col"
                class="sticky top-0 left-[2rem] z-30 bg-[#0c0c16] pr-2 text-left font-sans text-[10px] font-medium text-text-muted"
                style={{ 'box-shadow': '6px 0 10px -8px rgba(0,0,0,0.9)' }}
              >
                Player
              </th>
              <For each={rounds()}>
                {(r) => (
                  <th scope="col" class="sticky top-0 z-20 bg-[#0c0c16] p-0 pb-1 align-bottom" style={{ width: `${CELL}px` }}>
                    <a
                      href={props.links.round(r.n)}
                      aria-label={`Round ${r.n}, ${r.label}`}
                      title={`R${r.n} · ${r.label} · ${r.alive} players`}
                      class={`flex flex-col items-center gap-1 text-[9px] font-medium hover:text-accent-yellow ${r.n % 5 === 0 || r.n === rounds().length ? 'text-text-secondary' : 'text-text-muted'}`}
                    >
                      {r.n}
                      <span class="w-1.5 h-1.5 rounded-full" style={{ background: continentColor(r.continent) }} aria-hidden="true" />
                    </a>
                  </th>
                )}
              </For>
              <th scope="col" class="sticky top-0 z-20 bg-[#0c0c16] pl-2.5 text-right text-[9px] font-medium text-text-muted">
                Finds
              </th>
              <th scope="col" class="sticky top-0 z-20 bg-[#0c0c16] pl-2 pr-1 text-right text-[9px] font-medium text-text-muted">
                Mean
              </th>
            </tr>
          </thead>
          <tbody>
            <For each={rows()}>
              {(row) => (
                <tr>
                  <td
                    class={`sticky left-0 z-10 bg-[#0c0c16] p-0 text-[10px] ${props.season.winner === row.player.name ? 'text-accent-yellow font-bold' : 'text-text-muted'}`}
                  >
                    <div class="w-8 pr-1.5 text-right">{row.player.place ?? ''}</div>
                  </td>
                  <td class="sticky left-[2rem] z-10 bg-[#0c0c16] pr-2 whitespace-nowrap" style={{ 'box-shadow': '6px 0 10px -8px rgba(0,0,0,0.9)' }}>
                    <a
                      href={props.links.player(row.player.name)}
                      class="block max-w-[7.5rem] sm:max-w-[10rem] truncate font-sans text-xs text-text-primary hover:text-accent-yellow hover:underline underline-offset-2"
                      title={row.player.name}
                    >
                      <FlagName text={row.player.name} />
                    </a>
                  </td>
                  <For each={row.cells}>
                    {(c) => (
                      <td class="p-0">
                        <span
                          class="relative flex items-center justify-center rounded-[3px] text-[9px] font-medium"
                          style={cellStyle(c)}
                          title={cellTitle(row.player.name, c)}
                        >
                          {c.text}
                          <Show when={c.found && !c.fiveK}>
                            <span
                              class="absolute top-[2px] right-[2px] w-[5px] h-[5px] rounded-full"
                              style={{ background: FINDER_COLOR, 'box-shadow': '0 0 0 1px #0c0c16' }}
                              aria-hidden="true"
                            />
                          </Show>
                        </span>
                      </td>
                    )}
                  </For>
                  <td class="pl-2.5 text-right text-[11px] text-text-primary">{row.player.finds}</td>
                  <td class="pl-2 pr-1 text-right text-[11px] text-text-secondary">{row.player.meanRank?.toFixed(1) ?? '–'}</td>
                </tr>
              )}
            </For>
          </tbody>
        </table>
      </div>

      <div class="flex flex-wrap items-center gap-x-5 gap-y-2 text-xs text-text-secondary">
        <span class="inline-flex items-center gap-1.5">
          {m().legend[0]}
          <span class="inline-flex gap-0.5" aria-hidden="true">
            <For each={RAMP}>{(s) => <span class="w-3.5 h-3.5 rounded-[3px]" style={{ background: s.bg }} />}</For>
          </span>
          {m().legend[1]}
        </span>
        <span class="inline-flex items-center gap-1.5">
          <span class="relative w-3.5 h-3.5 rounded-[3px]" style={{ background: RAMP[2].bg }} aria-hidden="true">
            <span class="absolute top-[2px] right-[2px] w-[5px] h-[5px] rounded-full" style={{ background: FINDER_COLOR }} />
          </span>
          found it
        </span>
        <span class="inline-flex items-center gap-1.5">
          <span class="w-3.5 h-3.5 rounded-[3px]" style={{ background: FINDER_COLOR }} aria-hidden="true" />
          5K
        </span>
        <span class="inline-flex items-center gap-1.5">
          <span class="w-3.5 h-3.5 rounded-[3px]" style={{ background: RAMP[3].bg, 'box-shadow': 'inset 0 0 0 2px #ef4444' }} aria-hidden="true" />
          went out
        </span>
        <Show when={metric() === 'distance' || metric() === 'posted'}>
          <span class="inline-flex items-center gap-1.5">
            <span class="w-3.5 h-3.5 rounded-[3px] bg-white/[0.06]" aria-hidden="true" />
            no coordinates (round 1)
          </span>
        </Show>
        <span>The dot under each round number is its continent.</span>
      </div>
    </div>
  );
}
