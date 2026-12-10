import { createMemo, For, Show } from 'solid-js';
import { CONTINENTS, continentColor, isTopQuarter, placementPct } from '@tpg-kit/board';
import type { SeasonFile } from '@tpg-kit/board';
import { type ExplorerView, FINDER_COLOR, SUBMISSION_COLOR, BEST_COLOR } from './state';

const BAR_MAX = 60;

interface Column {
  n: number;
  label: string;
  /** 0..1 */
  height: number;
  barColor: string;
  dotColor: string | null;
  topDot: boolean;
  outMark: boolean;
  aria: string;
}

/**
 * The season scrubber under the map: one column per round. In the round and
 * season views a column's height is the field still alive and its dot the
 * continent; in the player view it's that player's placement (taller = better)
 * with a gold dot for every round they found.
 */
export function Timeline(props: {
  season: SeasonFile;
  view: ExplorerView;
  roundN: number;
  player: string | null;
  playing: boolean;
  onPick: (n: number) => void;
  onTogglePlay: () => void;
}) {
  const first = () => props.season.rounds[0].n;
  const last = () => props.season.rounds[props.season.rounds.length - 1].n;
  const maxAlive = () => props.season.rounds[0].alive;

  const columns = createMemo<Column[]>(() => {
    const name = props.view === 'player' ? props.player : null;
    return props.season.rounds.map((r) => {
      if (!name) {
        return {
          n: r.n,
          label: r.label,
          height: r.alive / maxAlive(),
          barColor: 'rgba(148,163,184,0.28)',
          dotColor: continentColor(r.continent),
          topDot: false,
          outMark: false,
          aria: `Round ${r.n}: ${r.label}, ${r.alive} players, ${r.finders.length} found it`,
        };
      }
      const res = r.results.find((x) => x.p === name);
      if (!res || res.rank == null) {
        return { n: r.n, label: r.label, height: 0, barColor: 'transparent', dotColor: null, topDot: false, outMark: false, aria: `Round ${r.n}: ${r.label}` };
      }
      const p = placementPct(res.rank, r.alive);
      const top = isTopQuarter(res.rank, r.alive);
      return {
        n: r.n,
        label: r.label,
        height: Math.max(0.05, 1 - p),
        barColor: top ? SUBMISSION_COLOR : 'rgba(148,163,184,0.45)',
        dotColor: null,
        topDot: res.found > 0,
        outMark: r.out.includes(name) || !!r.tiebreak?.out.includes(name),
        aria: `Round ${r.n}: ${r.label}, ${name} ${res.rank} of ${r.alive}${res.found ? ', found it' : ''}`,
      };
    });
  });

  function step(d: number) {
    const ns = props.season.rounds.map((r) => r.n);
    const i = ns.indexOf(props.roundN);
    const next = ns[Math.max(0, Math.min(ns.length - 1, i + d))];
    if (next !== undefined) props.onPick(next);
  }

  function onKeyDown(e: KeyboardEvent) {
    if (e.key === 'ArrowLeft') {
      e.preventDefault();
      step(-1);
    } else if (e.key === 'ArrowRight') {
      e.preventDefault();
      step(1);
    } else if (e.key === 'Home') {
      e.preventDefault();
      props.onPick(first());
    } else if (e.key === 'End') {
      e.preventDefault();
      props.onPick(last());
    }
  }

  const btn =
    'w-10 h-9 flex items-center justify-center rounded-lg border border-white/10 bg-white/5 text-text-primary hover:bg-white/10 disabled:opacity-40 disabled:cursor-not-allowed transition-colors';

  return (
    <section aria-label="Season timeline" class="shrink-0 border-t border-white/10 bg-bg-secondary/60 px-3 sm:px-4 pt-3 pb-2.5 space-y-2">
      <div class="flex flex-wrap items-center gap-2">
        <button type="button" class={btn} aria-label="Previous round" disabled={props.roundN === first()} onClick={() => step(-1)}>
          <svg class="w-4 h-4" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24" aria-hidden="true">
            <path stroke-linecap="round" stroke-linejoin="round" d="M15 18l-6-6 6-6" />
          </svg>
        </button>
        <button
          type="button"
          class="w-12 h-9 flex items-center justify-center rounded-lg bg-accent-yellow text-gray-900 hover:brightness-110 transition"
          aria-label={props.playing ? 'Pause' : 'Play the season'}
          onClick={() => props.onTogglePlay()}
        >
          <Show
            when={props.playing}
            fallback={
              <svg class="w-4 h-4" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                <path d="M7 5v14l11-7z" />
              </svg>
            }
          >
            <svg class="w-4 h-4" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
              <path d="M7 5h4v14H7zM13 5h4v14h-4z" />
            </svg>
          </Show>
        </button>
        <button type="button" class={btn} aria-label="Next round" disabled={props.roundN === last()} onClick={() => step(1)}>
          <svg class="w-4 h-4" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24" aria-hidden="true">
            <path stroke-linecap="round" stroke-linejoin="round" d="M9 6l6 6-6 6" />
          </svg>
        </button>
        <div class="text-[11px] font-semibold uppercase tracking-[0.16em] text-text-secondary ml-1">
          {props.view === 'player' && props.player ? `${props.player} · placement each round` : 'Players left each round'}
        </div>
        <div class="ml-auto hidden md:flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-text-secondary">
          <Show
            when={props.view === 'player'}
            fallback={
              <For each={CONTINENTS}>
                {(c) => (
                  <span class="inline-flex items-center gap-1.5">
                    <span class="w-2 h-2 rounded-full" style={{ background: c.color }} />
                    {c.name}
                  </span>
                )}
              </For>
            }
          >
            <span class="inline-flex items-center gap-1.5">
              <span class="w-2 h-2 rounded-sm" style={{ background: SUBMISSION_COLOR }} />
              Top quarter
            </span>
            <span class="inline-flex items-center gap-1.5">
              <span class="w-2 h-2 rounded-sm" style={{ background: BEST_COLOR }} />
              Rest of the field
            </span>
            <span class="inline-flex items-center gap-1.5">
              <span class="w-2 h-2 rounded-full" style={{ background: FINDER_COLOR }} />
              Found it
            </span>
          </Show>
        </div>
      </div>

      <div
        role="group"
        aria-label="Rounds — use the arrow keys to step"
        class="flex items-end gap-[3px] focus:outline-none"
        style={{ height: `${BAR_MAX + 18}px` }}
        onKeyDown={onKeyDown}
      >
        {/* The columns are made anew whenever the view or the player changes: a column is kept by its round, so its button stays (and the focus on it). */}
        <For each={columns()} keyed={(c) => c.n}>
          {(c) => {
            const selected = () => c().n === props.roundN;
            return (
              <button
                type="button"
                aria-label={c().aria}
                aria-current={selected() ? 'true' : undefined}
                title={`R${c().n} · ${c().label}`}
                tabindex={selected() ? 0 : -1}
                onClick={() => props.onPick(c().n)}
                class="group flex-1 min-w-0 h-full flex flex-col items-center justify-end gap-[3px] rounded-sm pt-0.5 hover:bg-white/[0.04] focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent-yellow"
              >
                <span class="w-1.5 h-1.5 rounded-full shrink-0" style={{ background: c().topDot ? FINDER_COLOR : 'transparent' }} />
                <span
                  class="w-full rounded-t-[2px] shrink-0"
                  style={{
                    height: `${Math.round(c().height * BAR_MAX)}px`,
                    background: selected() && props.view !== 'player' ? 'rgba(234,179,8,0.65)' : c().barColor,
                    'box-shadow': selected() ? '0 0 0 1.5px #eab308' : 'none',
                  }}
                />
                <span class="w-2 h-2 rounded-full shrink-0" style={{ background: c().outMark ? '#ef4444' : (c().dotColor ?? 'transparent') }} />
              </button>
            );
          }}
        </For>
      </div>

      <div class="flex justify-between text-[10px] font-mono text-text-secondary">
        <span>R{first()}</span>
        <span class="text-accent-yellow">
          R{props.roundN} · {props.season.rounds.find((r) => r.n === props.roundN)?.label}
        </span>
        <span>R{last()}</span>
      </div>
    </section>
  );
}
