import { createDeferred, createMemo, For, Loading, Match, Show, Switch } from 'solid-js';
import { useSearchParams } from '@solidjs/router';
import { siteApi } from '@tpg-kit/shell/api';
import type { SeasonFile } from '@tpg-kit/board';
import { usePageTitle } from '@tpg-kit/solid';
import { installedSite } from '@tpg-kit/shell';
import { SeasonHeader, seasonBase } from '../SeasonHeader';
import { Accuracy, Finding, Records, Rounds, Standings, Survival, Timing } from './sections';
import { SeasonGrid } from './SeasonGrid';
import { GameLog } from './GameLog';
import { DataFiles } from './DataFiles';
// The player picker is the public board's combobox, and the tables use the
// board's results-table styles; both live in its stylesheet.
import '@tpg-kit/widgets/leaderboard.css';

type SectionId = 'standings' | 'grid' | 'players' | 'rounds' | 'finding' | 'accuracy' | 'timing' | 'survival' | 'records' | 'data';

const GROUPS: { label: string; items: { id: SectionId; label: string; hint: (s: SeasonFile) => string }[] }[] = [
  {
    label: 'The season',
    items: [
      { id: 'standings', label: 'Standings', hint: () => 'Final places, wins, poles' },
      { id: 'grid', label: 'Whole season', hint: () => 'Every player × every round' },
      { id: 'players', label: 'Game logs', hint: () => 'One player, round by round' },
      { id: 'rounds', label: 'Rounds', hint: (s) => `All ${s.rounds.length}, one row each` },
    ],
  },
  {
    label: 'Stats',
    items: [
      { id: 'finding', label: 'Finding', hint: () => 'Who found it, and how fast' },
      { id: 'accuracy', label: 'Accuracy', hint: () => 'Did they play their closest photo' },
      { id: 'timing', label: 'Timing', hint: () => 'When they posted' },
      { id: 'survival', label: 'Survival', hint: () => 'Hot seats and the cuts' },
      { id: 'records', label: 'Records', hint: () => 'Bests, 5Ks, close calls' },
    ],
  },
  {
    label: 'Data',
    items: [{ id: 'data', label: 'Downloads', hint: () => 'Every data file' }],
  },
];
const IDS = new Set<string>(GROUPS.flatMap((g) => g.items.map((i) => i.id)));

/**
 * The season in tables — the Season Explorer's table-first sibling at
 * /games/<season id>/stats. A stat book of sortable tables, the whole season
 * as one grid, a game log per player and every data file to download.
 * State lives in the URL (?t=<section>, ?p=<player>, ?sort=<table>.<column>.<dir>).
 */
export function SeasonStats(props: { seasonId: string }) {
  // The page waits for the season under its <Loading>. A failure is caught here and warned about, and
  // answers null: the page says the season could not be loaded.
  const season = createMemo(() => {
    const id = props.seasonId;
    return siteApi()
      .seasons.load(id)
      .catch((e) => {
        console.warn(`[games] the season ${id} failed to load:`, e);
        return null;
      });
  });
  // The tab's title doesn't wait for it: "Season stats" until it has loaded.
  const loaded = createDeferred<SeasonFile | null>(() => season(), { loadingValue: null });
  usePageTitle(() => {
    const s = loaded();
    return s ? `Stats · ${s.title} · Season ${s.season}` : 'Season stats';
  }, installedSite().name);

  return (
    <div class="h-full bg-bg-primary">
      <Loading fallback={<div class="p-10 text-text-secondary">Loading the season…</div>}>
        <Show when={season()} fallback={<div class="p-10 text-text-secondary">This season could not be loaded.</div>}>
          {(s) => <Stats season={s()} />}
        </Show>
      </Loading>
    </div>
  );
}

function Stats(props: { season: SeasonFile }) {
  const [params, setParams] = useSearchParams();
  let scroller: HTMLDivElement | undefined;

  const s = () => props.season;
  const base = () => seasonBase(s());
  const section = createMemo<SectionId>(() => (typeof params.t === 'string' && IDS.has(params.t) ? (params.t as SectionId) : 'standings'));
  const player = createMemo(() => {
    const p = typeof params.p === 'string' ? params.p : '';
    return s().players.some((x) => x.name === p) ? p : (s().winner ?? s().finalists[0] ?? s().players[0].name);
  });

  const href = (t: SectionId, extra: Record<string, string> = {}) => {
    const q = new URLSearchParams({ ...(t === 'standings' ? {} : { t }), ...extra }).toString();
    return `${base()}/stats${q ? `?${q}` : ''}`;
  };
  const links = {
    player: (name: string) => href('players', { p: name }),
    round: (n: number) => `${base()}?r=${n}`,
    mapPlayer: (name: string) => `${base()}?v=player&p=${encodeURIComponent(name)}`,
  };
  const stem = () => `${s().id}`;
  const sectionProps = () => ({ season: s(), links, stem: stem() });

  const onPick = () => scroller?.scrollTo({ top: 0 });
  const pickPlayer = (name: string) => setParams({ p: name, sort: undefined });
  const navClass = (on: boolean) =>
    `shrink-0 md:shrink rounded-lg px-3 py-2 transition-colors ${on ? 'bg-accent-yellow/[0.12] text-yellow-100' : 'text-text-primary hover:bg-white/5'}`;

  return (
    <div class="h-full flex flex-col">
      <SeasonHeader
        season={s()}
        active="stats"
        mapHref={section() === 'players' && params.p ? links.mapPlayer(player()) : base()}
        statsHref={href(section(), section() === 'players' && params.p ? { p: player() } : {})}
      />

      <div ref={scroller} class="flex-1 min-h-0 overflow-y-auto">
        <div class="max-w-[1440px] mx-auto px-4 py-5 md:flex md:gap-8">
          <nav aria-label="Stat book" class="md:w-52 md:shrink-0 md:self-start md:sticky md:top-5 -mx-4 px-4 md:mx-0 md:px-0 mb-5 md:mb-0">
            <div class="flex md:flex-col gap-1 overflow-x-auto md:overflow-visible pb-1 md:pb-0">
              <For each={GROUPS}>
                {(g) => (
                  <>
                    <div class="hidden md:block px-3 pt-3 first:pt-0 pb-1 text-[10px] font-semibold uppercase tracking-[0.16em] text-text-muted">{g.label}</div>
                    <For each={g.items}>
                      {(item) => (
                        <a
                          href={href(item.id, item.id === 'players' && params.p ? { p: player() } : {})}
                          onClick={onPick}
                          class={navClass(section() === item.id)}
                          aria-current={section() === item.id ? 'page' : undefined}
                        >
                          <span class={`block text-sm whitespace-nowrap ${section() === item.id ? 'font-semibold' : 'font-medium'}`}>{item.label}</span>
                          <span class="hidden md:block text-[11px] text-text-secondary">{item.hint(s())}</span>
                        </a>
                      )}
                    </For>
                  </>
                )}
              </For>
            </div>
          </nav>

          <main class="flex-1 min-w-0">
            <Switch>
              <Match when={section() === 'standings'}>
                <Standings {...sectionProps()} />
              </Match>
              <Match when={section() === 'grid'}>
                <SeasonGrid {...sectionProps()} />
              </Match>
              <Match when={section() === 'players'}>
                <GameLog season={s()} player={player()} links={links} stem={stem()} onPlayer={pickPlayer} />
              </Match>
              <Match when={section() === 'rounds'}>
                <Rounds {...sectionProps()} />
              </Match>
              <Match when={section() === 'finding'}>
                <Finding {...sectionProps()} />
              </Match>
              <Match when={section() === 'accuracy'}>
                <Accuracy {...sectionProps()} />
              </Match>
              <Match when={section() === 'timing'}>
                <Timing {...sectionProps()} />
              </Match>
              <Match when={section() === 'survival'}>
                <Survival {...sectionProps()} />
              </Match>
              <Match when={section() === 'records'}>
                <Records {...sectionProps()} />
              </Match>
              <Match when={section() === 'data'}>
                <DataFiles season={s()} />
              </Match>
            </Switch>
          </main>
        </div>
      </div>
    </div>
  );
}
