import { createDeferred, createMemo, createSignal, Loading, Match, onSettled, Show, Switch as Branch } from 'solid-js';
import { useLocation, useSearchParams } from '@solidjs/router';
import { siteApi } from '@tpg-kit/shell/api';
import { roundByN } from '@tpg-kit/board';
import type { SeasonFile } from '@tpg-kit/board';
import { usePageTitle } from '@tpg-kit/solid';
import { installedSite } from '@tpg-kit/shell';
import { ExplorerMap } from './ExplorerMap';
import { Timeline } from './Timeline';
import { RoundPanel } from './RoundPanel';
import { PlayerPanel } from './PlayerPanel';
import { SeasonPanel } from './SeasonPanel';
import { SeasonHeader, seasonBase } from './SeasonHeader';
import { DEFAULT_LAYERS, type ExplorerLayers, type ExplorerView } from './state';
// The player picker is the public board's combobox; its styles live there.
import '@tpg-kit/widgets/leaderboard.css';

const VIEWS: { id: ExplorerView; label: string }[] = [
  { id: 'round', label: 'Round' },
  { id: 'player', label: 'Player' },
  { id: 'season', label: 'Season' },
];

const PLAY_MS = 1800;

/**
 * Season Explorer — a finished community season on one map: step or play
 * through the rounds, follow one player, or read the season's numbers.
 * State lives in the URL (?v=round|player|season, ?r=<round>, ?p=<player>)
 * so any view can be linked.
 */
export function SeasonExplorer(props: { seasonId: string }) {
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
  // The tab's title doesn't wait for it: "Season" until it has loaded.
  const loaded = createDeferred<SeasonFile | null>(() => season(), { loadingValue: null });
  usePageTitle(() => {
    const s = loaded();
    return s ? `${s.title} · Season ${s.season}` : 'Season';
  }, installedSite().name);

  return (
    <div class="h-full bg-bg-primary">
      <Loading fallback={<div class="p-10 text-text-secondary">Loading the season…</div>}>
        <Show when={season()} fallback={<div class="p-10 text-text-secondary">This season could not be loaded.</div>}>
          {(s) => <Explorer season={s()} />}
        </Show>
      </Loading>
    </div>
  );
}

function Explorer(props: { season: SeasonFile }) {
  const [params, setParams] = useSearchParams();
  const location = useLocation();
  const rounds = () => props.season.rounds;
  const lastN = () => rounds()[rounds().length - 1].n;

  const view = createMemo<ExplorerView>(() => {
    const v = params.v;
    return v === 'player' || v === 'season' ? v : 'round';
  });
  const roundN = createMemo(() => {
    const n = Number(params.r);
    return rounds().some((r) => r.n === n) ? n : lastN();
  });
  const player = createMemo(() => {
    const p = typeof params.p === 'string' ? params.p : '';
    return props.season.players.some((x) => x.name === p) ? p : (props.season.finalists[0] ?? props.season.players[0].name);
  });
  const round = createMemo(() => roundByN(props.season, roundN())!);

  const [highlight, setHighlight] = createSignal<string | null>(null);
  const [layers, setLayers] = createSignal<ExplorerLayers>(DEFAULT_LAYERS);
  const patchLayers = (patch: Partial<ExplorerLayers>) => setLayers((l) => ({ ...l, ...patch }));

  const go = (patch: { v?: ExplorerView; r?: number; p?: string }) => {
    const next = { v: patch.v ?? view(), r: patch.r ?? roundN(), p: patch.p ?? player() };
    if (patch.r !== undefined && patch.r !== roundN()) setHighlight(null);
    setParams(
      {
        v: next.v === 'round' ? undefined : next.v,
        r: next.r === lastN() ? undefined : String(next.r),
        p: next.v === 'player' || params.p ? next.p : undefined,
      },
      { replace: true },
    );
  };

  // ─── Play through the season ───
  const [playing, setPlaying] = createSignal(false);
  let timer: ReturnType<typeof setInterval> | undefined;
  const stop = () => {
    setPlaying(false);
    if (timer) clearInterval(timer);
    timer = undefined;
  };
  const togglePlay = () => {
    if (playing()) return stop();
    if (roundN() === lastN()) go({ r: rounds()[0].n });
    setPlaying(true);
    timer = setInterval(() => {
      const i = rounds().findIndex((r) => r.n === roundN());
      if (i < 0 || i >= rounds().length - 1) return stop();
      go({ r: rounds()[i + 1].n });
    }, PLAY_MS);
  };
  // Leaving the page stops the play's timer.
  onSettled(() => () => {
    if (timer) clearInterval(timer);
  });
  const pick = (n: number) => {
    stop();
    go({ r: n });
  };

  const openRound = (n: number) => {
    stop();
    go({ v: 'round', r: n });
  };
  const openPlayer = (name: string) => go({ v: 'player', p: name });

  const s = () => props.season;

  return (
    <div class="h-full flex flex-col">
      <SeasonHeader
        season={s()}
        active="map"
        mapHref={`${seasonBase(s())}${location.search}`}
        statsHref={`${seasonBase(s())}/stats${view() === 'player' ? `?t=players&p=${encodeURIComponent(player())}` : ''}`}
      />

      <div class="flex-1 min-h-0 overflow-y-auto md:overflow-hidden flex flex-col md:flex-row">
        <aside class="order-2 md:order-1 md:w-[380px] shrink-0 md:overflow-y-auto border-t md:border-t-0 md:border-r border-white/10 bg-bg-secondary/40">
          <div class="p-4 space-y-4">
            <div role="tablist" aria-label="Explore by" class="flex p-1 rounded-lg bg-white/5 text-sm">
              {VIEWS.map((v) => (
                <button
                  type="button"
                  role="tab"
                  aria-selected={view() === v.id ? 'true' : 'false'}
                  onClick={() => go({ v: v.id })}
                  class={`flex-1 h-9 rounded-md transition-colors ${view() === v.id ? 'bg-accent-yellow/20 text-yellow-100 font-semibold' : 'text-text-secondary hover:text-text-primary'}`}
                >
                  {v.label}
                </button>
              ))}
            </div>
            <Branch>
              <Match when={view() === 'round'}>
                <RoundPanel
                  season={s()}
                  round={round()}
                  highlight={highlight()}
                  layers={layers()}
                  onLayers={patchLayers}
                  onHighlight={setHighlight}
                  onOpenPlayer={openPlayer}
                />
              </Match>
              <Match when={view() === 'player'}>
                <PlayerPanel season={s()} player={player()} round={round()} onPlayer={(name) => go({ p: name })} onOpenRound={openRound} />
              </Match>
              <Match when={view() === 'season'}>
                <SeasonPanel season={s()} layers={layers()} onLayers={patchLayers} onOpenRound={openRound} onOpenPlayer={openPlayer} />
              </Match>
            </Branch>
          </div>
        </aside>

        <div class="order-1 md:order-2 flex-none h-[72vh] md:h-auto md:flex-1 min-w-0 flex flex-col">
          <div class="flex-1 min-h-0 relative">
            <ExplorerMap
              season={s()}
              view={view()}
              round={round()}
              player={player()}
              highlight={highlight()}
              layers={layers()}
              onPickRound={pick}
              onOpenRound={openRound}
              onHighlight={setHighlight}
            />
          </div>
          <Timeline season={s()} view={view()} roundN={roundN()} player={player()} playing={playing()} onPick={pick} onTogglePlay={togglePlay} />
        </div>
      </div>
    </div>
  );
}
