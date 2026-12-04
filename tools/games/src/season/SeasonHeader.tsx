import { Show } from 'solid-js';
import { A } from '@solidjs/router';
import type { SeasonFile } from '@tpg-kit/board';

/** Where a season's pages live: /games/<id> (the map) and /games/<id>/stats. */
export const seasonBase = (season: SeasonFile) => `/games/${season.id}`;

/** The header both season pages share, with the Map | Stats switch. */
export function SeasonHeader(props: {
  season: SeasonFile;
  active: 'map' | 'stats';
  /** Where the switch goes, so it can carry the player you're looking at across. */
  mapHref: string;
  statsHref: string;
}) {
  const s = () => props.season;
  const finalLine = () => (s().winner ? `Winner: ${s().winner}` : s().finalists.length === 2 ? `Final: ${s().finalists[0]} vs ${s().finalists[1]}` : '');
  const tab = (on: boolean) =>
    `px-4 py-1.5 rounded-md transition-colors ${on ? 'bg-accent-yellow/20 text-yellow-100 font-semibold' : 'text-text-secondary hover:text-text-primary'}`;

  return (
    <header
      class="shrink-0 border-b border-white/10 px-4 py-2.5 flex flex-wrap items-center gap-x-4 gap-y-1.5"
      style={{ background: 'radial-gradient(60% 160% at 10% -60%, rgba(234,179,8,0.14), transparent 60%)' }}
    >
      <A href="/games" class="inline-flex items-center gap-1 text-xs text-text-secondary hover:text-text-primary">
        <svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24" aria-hidden="true">
          <path stroke-linecap="round" stroke-linejoin="round" d="M15 19l-7-7 7-7" />
        </svg>
        Games
      </A>
      <div class="flex items-baseline gap-2 min-w-0">
        <h1 class="text-lg font-bold text-text-primary truncate">{s().title}</h1>
        <span class="text-[11px] font-semibold uppercase tracking-[0.16em] text-accent-yellow">Season {s().season}</span>
      </div>
      <span class="text-xs text-text-secondary">
        {s().community} · hosted by {s().host} · {s().rounds.length} rounds · {s().players.length} players
      </span>
      <div class="ml-auto flex flex-wrap items-center gap-3">
        <nav aria-label="Season pages" class="flex p-0.5 rounded-lg bg-white/5 text-sm">
          <A href={props.mapHref} class={tab(props.active === 'map')} aria-current={props.active === 'map' ? 'page' : undefined}>
            Map
          </A>
          <A href={props.statsHref} class={tab(props.active === 'stats')} aria-current={props.active === 'stats' ? 'page' : undefined}>
            Stats
          </A>
        </nav>
        <Show when={finalLine()}>
          <span class="text-xs rounded-full border border-accent-yellow/40 px-2.5 py-1 text-yellow-100">{finalLine()}</span>
        </Show>
      </div>
    </header>
  );
}
