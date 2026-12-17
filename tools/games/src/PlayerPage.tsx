import { createDeferred, createMemo, For, Loading, Show } from 'solid-js';
import { useParams } from '@solidjs/router';
import { CountryFlag } from '@tpg-kit/ui';
import { Hero, Avatar, GamesMap, Collapsible, type MapField } from '@tpg-kit/widgets';
import { getDistance } from '@tpg-kit/geo';
import { getColor } from '@tpg-kit/base';
import { usePageTitle } from '@tpg-kit/solid';
import { installedSite, toolLinkOptions } from '@tpg-kit/shell';
import { playerDatasetLink } from '@tpg-kit/links';
import { formatPoints, flagCode, formatRoundDate, type Game, type RawUserSubmission, type Round } from '@tpg-kit/board';
import type { SheetRoundResult } from '@tpg-kit/client';
import { siteApi } from '@tpg-kit/shell/api';
import { formatDistance } from '@tpg-kit/shell/settings';

interface EnrichedSub {
  sub: RawUserSubmission;
  round: Round | undefined;
  distanceKm: number | null;
}

/** A submission with place/5K/points resolved from the sheet (else the API). */
interface DecoratedSub extends EnrichedSub {
  place: number;
  is5k: boolean;
  /** Official points that round, when the sheet has them. */
  points: number | null;
}

interface SeasonGroup {
  season: number;
  subs: DecoratedSub[];
  wins: number;
  fives: number;
  bestPlace: number;
  avgPlace: number;
  latestRound: number;
}

interface GameGroup {
  game: number;
  seasons: SeasonGroup[];
  totalRounds: number;
  wins: number;
  fives: number;
  latestRound: number;
  color: string;
}

const MEDAL: Record<number, string> = { 1: '#fcd34d', 2: '#cbd5e1', 3: '#d8a373' };

const NO_GAMES: Game[] = [];
const NO_ROUNDS = new Map<string, Round>();
const NO_SHEET_RESULTS = new Map<string, SheetRoundResult>();

function statsOf(subs: DecoratedSub[]) {
  const placed = subs.filter((s) => s.place > 0).map((s) => s.place);
  return {
    wins: subs.filter((s) => s.place === 1).length,
    fives: subs.filter((s) => s.is5k).length,
    bestPlace: placed.length ? Math.min(...placed) : 0,
    avgPlace: placed.length ? placed.reduce((a, b) => a + b, 0) / placed.length : 0,
  };
}

export function PlayerPage() {
  const params = useParams();
  const discordId = () => params.id ?? '';

  // The page waits for these two under its <Loading>: the player's submissions, and the games (for their
  // names). A failure is caught here and warned about: without the player the page stays empty, and without
  // the list the games go by their numbers.
  const profile = createMemo(() => {
    const id = discordId();
    return siteApi()
      .games.loadPlayerProfile(id)
      .catch((e) => {
        console.warn('[games] the player failed to load:', e);
        return null;
      });
  });
  const games = createMemo(() =>
    siteApi()
      .games.fetchGames()
      .catch((e): Game[] => {
        console.warn('[games] the games failed to load:', e);
        return NO_GAMES;
      }),
  );
  const gameName = (id: number) => games().find((g) => g.id === id)?.name ?? `Game ${id}`;

  // The tab's title doesn't wait for the player: "Player" until it has the name.
  const knownName = createDeferred(() => profile()?.name, { loadingValue: undefined });
  usePageTitle(() => `${knownName() ?? 'Player'} · Games`, installedSite().name);

  // The rounds of the games played, and below them the sheets' results: neither holds the page. The
  // submissions show as soon as the player is in, and their seasons, distances and official points fill in.
  //
  // Three requests in a row, and each needs the answer before it: the player (the submissions and the
  // name); then the rounds of the games those submissions are in; then the sheets of the seasons those
  // rounds are in, under that name (a submission names its game and its round, and only the round says
  // which season). With each taking its time, Solid's attribution engine calls the chain an
  // ASYNC_WATERFALL: it is what the data needs, and none of the three can start sooner.
  const roundsOf = async (subs: RawUserSubmission[]) => {
    const map = new Map<string, Round>();
    const gameIds = [...new Set(subs.map((s) => s.game))];
    await Promise.all(
      gameIds.map(async (gid) => {
        try {
          const rs = await siteApi().games.fetchRounds(gid);
          for (const r of rs) map.set(`${gid}:${r.number}`, r);
        } catch {
          /* best effort */
        }
      }),
    );
    return map;
  };
  const roundMap = createDeferred(
    () => {
      const subs = profile()?.submissions;
      return subs ? roundsOf(subs) : NO_ROUNDS;
    },
    { loadingValue: NO_ROUNDS },
  );

  const enriched = createMemo<EnrichedSub[]>(() => {
    const subs = profile()?.submissions ?? [];
    const map = roundMap();
    return subs.map((sub) => {
      const round = map.get(`${sub.game}:${sub.round}`);
      const distanceKm = round ? getDistance({ lat: sub.latitude, lng: sub.longitude }, round.target) : null;
      return { sub, round, distanceKm };
    });
  });

  // Official points/place/5K from the sheets (where we have them), keyed by
  // `${game}:${round}`. Loads only the seasons this player actually played.
  const sheetResults = createDeferred(
    () => {
      const base = enriched();
      const name = profile()?.name;
      if (!name || base.length === 0) return NO_SHEET_RESULTS;
      const gameSeasons = base.filter((e) => e.round).map((e) => ({ game: e.sub.game, season: e.round!.season }));
      return siteApi()
        .games.loadPlayerSheetResults(name, gameSeasons)
        .catch((e) => {
          console.warn("[games] the player's sheet results failed to load:", e);
          return NO_SHEET_RESULTS;
        });
    },
    { loadingValue: NO_SHEET_RESULTS },
  );

  // Resolve place/5K/points per submission: the official sheet when we have it,
  // otherwise the API's own (often-missing) place/flags.
  const decorated = createMemo<DecoratedSub[]>(() => {
    const sheet = sheetResults();
    return enriched().map((e) => {
      const sr = sheet.get(`${e.sub.game}:${e.sub.round}`);
      return {
        ...e,
        place: sr ? sr.place : e.sub.place > 0 ? e.sub.place : 0,
        is5k: sr ? sr.is5k : e.sub['5k'] || e.sub.antipode_5k,
        points: sr ? sr.points : null,
      };
    });
  });

  // game → season → rounds, newest first throughout.
  const byGame = createMemo<GameGroup[]>(() => {
    const gameMap = new Map<number, DecoratedSub[]>();
    for (const e of decorated()) {
      const list = gameMap.get(e.sub.game);
      if (list) list.push(e);
      else gameMap.set(e.sub.game, [e]);
    }

    const out = [...gameMap.entries()].map(([game, subs]) => {
      const seasonMap = new Map<number, DecoratedSub[]>();
      for (const e of subs) {
        const season = e.round?.season ?? 0;
        const list = seasonMap.get(season);
        if (list) list.push(e);
        else seasonMap.set(season, [e]);
      }
      const seasons: SeasonGroup[] = [...seasonMap.entries()]
        .map(([season, list]) => {
          list.sort((a, b) => b.sub.round - a.sub.round);
          return { season, subs: list, latestRound: list[0]?.sub.round ?? 0, ...statsOf(list) };
        })
        .sort((a, b) => b.season - a.season || b.latestRound - a.latestRound);

      const s = statsOf(subs);
      return {
        game,
        seasons,
        totalRounds: subs.length,
        wins: s.wins,
        fives: s.fives,
        latestRound: Math.max(...subs.map((e) => e.sub.round)),
        color: '',
      };
    });
    out.sort((a, b) => b.latestRound - a.latestRound);
    out.forEach((g, i) => (g.color = getColor(i)));
    return out;
  });

  // All guesses on one coverage map, colored per game.
  const coverageField = createMemo<MapField[]>(() => {
    const colorOf = new Map(byGame().map((g) => [g.game, g.color]));
    return decorated().map((d) => ({
      coord: { lat: d.sub.latitude, lng: d.sub.longitude },
      place: d.place,
      color: colorOf.get(d.sub.game),
      name: `${gameName(d.sub.game)} · R${d.sub.round}`,
      points: d.points ?? undefined,
      distanceKm: d.distanceKm ?? undefined,
    }));
  });

  // "View in TPG Tools" — load this player by name into Analysis, pulling
  // their full tracker dataset (every guess, across all trackers).
  const toolsLink = createMemo(() => {
    const name = profile()?.name;
    return name ? playerDatasetLink(name, toolLinkOptions()) : '#';
  });

  const stats = createMemo(() => {
    const dec = decorated();
    const seasons = new Set(dec.map((d) => d.round?.season).filter((v) => v !== undefined));
    return {
      rounds: dec.length,
      wins: dec.filter((d) => d.place === 1).length,
      fives: dec.filter((d) => d.is5k).length,
      games: new Set(dec.map((d) => d.sub.game)).size,
      seasons: seasons.size,
    };
  });

  return (
    <div class="h-full overflow-y-auto bg-bg-primary">
      {/* `on`: another player shows the line again, where the player before would be the wrong one to keep.
          No link leads from a player to another, but the history does (an entry more than one step back),
          and the router hands this same page the new id. */}
      <Loading on={discordId()} fallback={<div class="p-10 text-text-muted">Loading player…</div>}>
        <Show when={profile()}>
          {(player) => (
            <>
              <Hero
                backHref="/games"
                backLabel="Games"
                eyebrow="Player"
                title={player().name}
                subtitle={
                  <span class="flex flex-wrap gap-x-4 gap-y-1">
                    <span>{stats().games} games</span>
                    <span>{stats().seasons} seasons</span>
                    <span>{stats().rounds} rounds</span>
                    <span>{stats().wins} wins</span>
                    <span class="text-accent-yellow">{stats().fives} 5Ks</span>
                  </span>
                }
                right={<Avatar name={player().name} id={discordId()} size={56} />}
              />

              <div class="max-w-4xl mx-auto px-4 sm:px-6 py-6 space-y-6">
                <Show when={coverageField().length > 0}>
                  <div>
                    <div class="flex items-center justify-between mb-3">
                      <h2 class="text-sm font-semibold uppercase tracking-wider text-text-muted">Coverage</h2>
                      <a
                        href={toolsLink()}
                        class="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-accent-yellow/15 text-accent-yellow hover:bg-accent-yellow/25 border border-accent-yellow/30 transition-all"
                      >
                        View in TPG Tools
                        <svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                          <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M14 5l7 7m0 0l-7 7m7-7H3" />
                        </svg>
                      </a>
                    </div>
                    <div class="h-72 sm:h-96 rounded-2xl border border-white/10 overflow-hidden">
                      <GamesMap target={null} field={coverageField()} />
                    </div>
                  </div>
                </Show>

                <Show when={byGame().length > 0} fallback={<div class="text-text-muted text-sm py-10 text-center">No submissions found.</div>}>
                  <div class="space-y-3">
                    <For each={byGame()}>
                      {(grp, gi) => (
                        <Collapsible
                          accent={grp.color}
                          defaultOpen={gi() === 0}
                          storageKey={`gp_g${grp.game}`}
                          header={
                            <div class="flex items-center justify-between gap-3">
                              <div class="flex items-center gap-2.5 min-w-0">
                                <span class="w-2.5 h-2.5 rounded-full shrink-0" style={{ background: grp.color }} />
                                <span class="text-base font-bold text-text-primary truncate">{gameName(grp.game)}</span>
                              </div>
                              <div class="flex items-center gap-1.5 text-[11px] shrink-0">
                                <Pill>{grp.totalRounds} rounds</Pill>
                                <Show when={grp.wins}>
                                  <Pill accent="#fcd34d">🏆 {grp.wins}</Pill>
                                </Show>
                                <Show when={grp.fives}>
                                  <Pill accent="#eab308">● {grp.fives}</Pill>
                                </Show>
                              </div>
                            </div>
                          }
                        >
                          <div class="p-2 sm:p-3 space-y-2">
                            <For each={grp.seasons}>
                              {(sg, si) => (
                                <Collapsible
                                  accent={grp.color}
                                  class="bg-white/[0.02]"
                                  defaultOpen={si() === 0}
                                  storageKey={`gp_g${grp.game}_s${sg.season}`}
                                  header={
                                    <div class="flex items-center justify-between gap-3">
                                      <div class="flex items-center gap-2">
                                        <span class="text-xs font-bold px-2 py-0.5 rounded-md" style={{ background: `${grp.color}22`, color: grp.color }}>
                                          {sg.season > 0 ? `Season ${sg.season}` : 'Other'}
                                        </span>
                                        <span class="text-xs text-text-muted">{sg.subs.length} rounds</span>
                                      </div>
                                      <div class="flex items-center gap-3 text-[11px] text-text-muted tabular-nums">
                                        <Show when={sg.wins}>
                                          <span class="text-accent-yellow">{sg.wins}W</span>
                                        </Show>
                                        <Show when={sg.bestPlace}>
                                          <span>best #{sg.bestPlace}</span>
                                        </Show>
                                        <Show when={sg.avgPlace}>
                                          <span>avg {sg.avgPlace.toFixed(0)}</span>
                                        </Show>
                                      </div>
                                    </div>
                                  }
                                >
                                  <div class="px-2 pb-2 space-y-0.5">
                                    <div class="hidden sm:grid grid-cols-[2rem_1fr_5rem_5rem_2rem] gap-3 px-2 pb-1 text-[10px] uppercase tracking-wider text-text-muted font-semibold">
                                      <span class="text-center">#</span>
                                      <span>Round</span>
                                      <span class="text-right">Points</span>
                                      <span class="text-right">Distance</span>
                                      <span class="text-center">5K</span>
                                    </div>
                                    <For each={sg.subs}>
                                      {(d) => (
                                        <a
                                          href={d.round ? `/games/${d.sub.game}/seasons/${d.round.season}` : '#'}
                                          class="grid grid-cols-[2rem_1fr_auto] sm:grid-cols-[2rem_1fr_5rem_5rem_2rem] gap-3 items-center px-2 py-1.5 rounded-lg hover:bg-white/[0.05] transition-colors"
                                        >
                                          <span
                                            class="w-7 h-7 rounded-full flex items-center justify-center text-[11px] font-bold tabular-nums"
                                            style={
                                              MEDAL[d.place]
                                                ? { background: MEDAL[d.place], color: '#0f0f1a' }
                                                : { background: 'rgba(255,255,255,0.05)', color: '#94a3b8' }
                                            }
                                          >
                                            {d.place > 0 ? d.place : '·'}
                                          </span>
                                          <div class="min-w-0">
                                            <div class="text-sm text-text-primary flex items-center gap-1.5">
                                              R{d.sub.round}
                                              <CountryFlag code={flagCode(d.round?.country)} />
                                            </div>
                                            <Show when={d.round?.endTs}>
                                              <div class="text-[11px] text-text-muted">{formatRoundDate(d.round!.endTs)}</div>
                                            </Show>
                                          </div>
                                          <span class="hidden sm:block text-xs font-mono text-text-secondary text-right tabular-nums">
                                            {d.points === null ? '—' : formatPoints(d.points)}
                                          </span>
                                          <span class="hidden sm:block text-xs text-text-secondary text-right tabular-nums">
                                            {d.distanceKm === null ? '—' : formatDistance(d.distanceKm, { decimals: 0 })}
                                          </span>
                                          <span class="hidden sm:flex justify-center">
                                            <Show when={d.is5k}>
                                              <span class="text-accent-yellow" title="5K">
                                                ●
                                              </span>
                                            </Show>
                                          </span>
                                        </a>
                                      )}
                                    </For>
                                  </div>
                                </Collapsible>
                              )}
                            </For>
                          </div>
                        </Collapsible>
                      )}
                    </For>
                  </div>
                </Show>
              </div>
            </>
          )}
        </Show>
      </Loading>
    </div>
  );
}

function Pill(props: { children: any; accent?: string }) {
  return (
    <span class="px-2 py-0.5 rounded-full bg-white/5 text-text-muted font-medium" style={props.accent ? { color: props.accent } : undefined}>
      {props.children}
    </span>
  );
}

export default PlayerPage;
