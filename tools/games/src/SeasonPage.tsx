import { createDeferred, createMemo, createSignal, Loading, Show } from 'solid-js';
import { useParams } from '@solidjs/router';
import { CountryFlag } from '@tpg-kit/ui';
import { getDistance } from '@tpg-kit/geo';
import { usePageTitle } from '@tpg-kit/solid';
import { installedSite, toolLinkOptions } from '@tpg-kit/shell';
import { Hero, StandingsTable, RoundLeaderboard, RoundSelector, GamesMap, LiveBadge, type MapField, type RoundSelection } from '@tpg-kit/widgets';
import { roundsInSeason, isLiveRound, type GameSummary, type SeasonProgress, type StandingsResult } from '@tpg-kit/client';
import { normalizeName, formatRoundDate, flagCode, type Game, type ScoredSubmission } from '@tpg-kit/board';
import { roundTargetLink, roundFieldLink } from '@tpg-kit/links';
import { siteApi } from '@tpg-kit/shell/api';

const NO_GAMES: Game[] = [];
const NO_NAMES = new Map<string, string>();
const NO_FIELD: ScoredSubmission[] = [];
/** Standings that failed to load read as a season with none. */
const NO_STANDINGS: StandingsResult = { source: 'api', standings: [], roundsFailed: 0 };

export function SeasonPage() {
  const params = useParams();
  const gameId = () => Number(params.id);
  const season = () => Number(params.season);

  // The page doesn't wait for these three: it opens with what it has ("Game", ids for names, no rounds)
  // and each fills in. A failure is caught here and warned about, and reads as nothing loaded.
  const games = createDeferred(
    () =>
      siteApi()
        .games.fetchGames()
        .catch((e): Game[] => {
          console.warn('[games] the games failed to load:', e);
          return NO_GAMES;
        }),
    { loadingValue: NO_GAMES },
  );
  const game = () => games().find((g) => g.id === gameId());
  usePageTitle(() => `${game()?.name ?? `Game ${gameId()}`} · Season ${season()}`, installedSite().name);
  const names = createDeferred(() => siteApi().games.fetchPlayerNames(), { loadingValue: NO_NAMES });
  const summary = createDeferred<GameSummary | null>(
    () => {
      const id = gameId();
      return siteApi()
        .games.loadGameSummary(id)
        .catch((e) => {
          console.warn(`[games] game ${id} failed to load:`, e);
          return null;
        });
    },
    { loadingValue: null },
  );

  const seasonRounds = createMemo(() => {
    const s = summary();
    return s ? roundsInSeason(s.rounds, season()) : [];
  });
  const activeRoundOfSeason = createMemo(() => {
    const a = summary()?.active;
    return a && a.season === season() ? a : null;
  });

  // Standings — official sheet when we have one, else reconstructed from the API
  // (the API path fans out a request per round, hence the progress callback).
  // The list waits for them under its <Loading>, behind that progress, which starts over with the game
  // and the season. A failure is caught here and warned about: the season reads as one with no standings.
  const [progress, setProgress] = createSignal<SeasonProgress | null>(() => {
    gameId();
    season();
    return null;
  });
  const standings = createMemo(() => {
    const g = gameId();
    const s = season();
    return siteApi()
      .games.loadStandings(g, s, setProgress)
      .catch((e) => {
        console.warn(`[games] the standings of game ${g}, season ${s} failed to load:`, e);
        return NO_STANDINGS;
      });
  });
  // What the rest of the page takes of them (the "Official" tag, the rounds that failed, the sheet's points
  // on a round): the standings that have loaded, without waiting.
  const standingsSoFar = createDeferred<StandingsResult | null>(() => standings(), { loadingValue: null });

  // "All" = season standings (map shows the latest round); a number = that round.
  const [selected, setSelected] = createSignal<RoundSelection>('all');
  const displayRound = createMemo(() => {
    const rounds = seasonRounds(); // newest first
    if (rounds.length === 0) return null;
    if (selected() === 'all') return rounds.find((r) => isLiveRound(r)) ?? rounds[0];
    return rounds.find((r) => r.number === selected()) ?? null;
  });
  const displayIsLive = createMemo(() => {
    const r = displayRound();
    return !!r && isLiveRound(r);
  });

  // The shown round's scored field. A round's list waits for it under its <Loading>. The map and the
  // Analyse link take `fieldSoFar`: no field at first, then the last one loaded until the next lands. A
  // failure is caught here and warned about: the round reads as one with no submissions.
  const field = createMemo(() => {
    const r = displayRound();
    if (!r) return NO_FIELD;
    return siteApi()
      .games.loadRoundField(gameId(), r)
      .catch((e) => {
        console.warn(`[games] round ${r.number}'s submissions failed to load:`, e);
        return NO_FIELD;
      });
  });
  const fieldSoFar = createDeferred(() => field(), { loadingValue: NO_FIELD });

  // Active-round breakdown (submitted vs pending) for the live round. It fills in; a failure is caught
  // here and warned about, and reads as no breakdown.
  const active = createDeferred(
    () => {
      if (!activeRoundOfSeason()) return null;
      const id = gameId();
      return siteApi()
        .games.loadActiveRound(id)
        .catch((e) => {
          console.warn(`[games] game ${id}'s live round failed to load:`, e);
          return null;
        });
    },
    { loadingValue: null },
  );
  const pendingOnDisplay = createMemo(() => (displayIsLive() ? (active()?.pendingList ?? []) : []));

  // True when the shown round's points come from the official sheet.
  const roundOfficial = createMemo(() => {
    const r = displayRound();
    const st = standingsSoFar();
    return !!(st?.source === 'sheet' && r && st.roundPoints?.has(r.number));
  });

  // The round leaderboard: API field for geometry/distance, the official
  // per-round points overlaid (and re-ranked) when the sheet has them, plus
  // pending (unscored) submissions appended on the live round.
  const ranked = (scored: ScoredSubmission[]): ScoredSubmission[] => {
    const r = displayRound();
    const st = standingsSoFar();
    const nm = names();
    const sheetPts = st?.source === 'sheet' && r ? st.roundPoints?.get(r.number) : undefined;

    const list: ScoredSubmission[] = scored.map((s) => {
      const key = normalizeName(nm.get(s.discordId) ?? s.discordId);
      const p = sheetPts?.get(key);
      return p === undefined ? { ...s } : { ...s, points: { distance: 0, ranking: 0, bonus: 0, total: p } };
    });

    if (displayIsLive() && r) {
      for (const p of pendingOnDisplay()) {
        const coord = { lat: p.latitude, lng: p.longitude };
        list.push({
          discordId: p.player,
          coord,
          place: 0,
          isTie: false,
          is5k: false,
          isAntipode5k: false,
          distanceKm: getDistance(coord, r.target),
          points: { distance: 0, ranking: 0, bonus: 0, total: 0 },
          pending: true,
        });
      }
    }

    // Scored first (points desc), then pending (distance asc).
    list.sort((a, b) => (a.pending !== b.pending ? (a.pending ? 1 : -1) : a.pending ? a.distanceKm - b.distanceKm : b.points.total - a.points.total));
    let place = 0;
    let prev: number | null = null;
    list.forEach((s, i) => {
      if (s.pending) {
        s.place = 0;
        return;
      }
      if (prev === null || s.points.total < prev - 1e-6) place = i + 1;
      s.place = place;
      prev = s.points.total;
    });
    return list;
  };
  const roundFieldDisplay = createMemo(() => ranked(field()));

  // Map field derived from the round leaderboard (so the map and list agree),
  // carrying the submitter name for the right-click popup.
  const mapField = createMemo<MapField[]>(() => {
    const nm = names();
    return ranked(fieldSoFar()).map((s) => ({
      coord: s.coord,
      place: s.place,
      pending: s.pending,
      name: nm.get(s.discordId) || s.discordId,
      points: s.pending ? undefined : s.points.total,
      distanceKm: s.distanceKm,
    }));
  });

  // Deep-link field entries (named) — scored + pending for the live round.
  const deepLinkField = createMemo(() => {
    const nm = names();
    const named = fieldSoFar().map((f) => ({
      name: nm.get(f.discordId) || f.discordId,
      coord: f.coord,
    }));
    for (const p of pendingOnDisplay()) {
      named.push({ name: nm.get(p.player) || p.player, coord: { lat: p.latitude, lng: p.longitude } });
    }
    return named;
  });

  return (
    <div class="h-full overflow-y-auto bg-bg-primary">
      <Hero
        backHref={`/games/${gameId()}`}
        backLabel={game()?.name ?? 'Game'}
        eyebrow={game()?.name ?? 'Season'}
        title={`Season ${season()}`}
        subtitle={<span>{seasonRounds().length} rounds</span>}
        right={
          <Show when={activeRoundOfSeason()}>
            <LiveBadge />
          </Show>
        }
      />

      <div class="max-w-6xl mx-auto px-4 sm:px-6 py-6 grid gap-6 lg:grid-cols-[1fr_minmax(360px,42%)]">
        {/* Leaderboard — season standings ("All") or a single round's results */}
        <section class="min-w-0 order-2 lg:order-1">
          <div class="flex items-center justify-between mb-3">
            <h2 class="text-sm font-semibold uppercase tracking-wider text-text-muted">
              <Show when={selected() === 'all'} fallback={<span>Round {typeof selected() === 'number' ? selected() : ''} results</span>}>
                Standings
              </Show>
            </h2>
            <Show when={standingsSoFar()?.source === 'sheet'}>
              <span class="text-[11px] text-accent-green/90 flex items-center gap-1" title="Points read from the official leaderboard sheet">
                <svg class="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z" />
                </svg>
                Official
              </span>
            </Show>
            <Show when={selected() === 'all' && standingsSoFar()?.roundsFailed}>
              {(failed) => (
                <span class="text-[11px] text-accent-orange" title="Some rounds failed to load">
                  {failed()} round(s) unavailable
                </span>
              )}
            </Show>
          </div>

          <Show
            when={selected() === 'all'}
            fallback={
              // `on`: another round shows the line again, in place of the round before.
              <Loading on={displayRound()} fallback={<div class="text-text-muted text-sm py-10 text-center">Loading round…</div>}>
                <Show
                  when={roundFieldDisplay().length > 0}
                  fallback={<div class="text-text-muted text-sm py-10 text-center">No submissions for this round yet.</div>}
                >
                  <RoundLeaderboard field={roundFieldDisplay()} names={names()} live={displayIsLive()} estimate={!roundOfficial()} />
                </Show>
              </Loading>
            }
          >
            {/* `on`: another game or season shows the progress again, in place of the season before. No link
                leads from a season to another, but the history does (an entry more than one step back), and
                the router hands this same page the new params. */}
            <Loading on={[gameId(), season()]} fallback={<StandingsLoading progress={progress()} />}>
              <Show
                when={standings().standings.length > 0}
                fallback={<div class="text-text-muted text-sm py-10 text-center">No standings yet for this season.</div>}
              >
                <StandingsTable standings={standings().standings} estimate={standings().source === 'api'} />
              </Show>
            </Loading>
          </Show>
        </section>

        {/* Round map + selector + deep links */}
        <aside class="order-1 lg:order-2 lg:sticky lg:top-4 self-start space-y-3">
          <Show when={seasonRounds().length > 0}>
            <RoundSelector rounds={seasonRounds()} selected={selected()} onSelect={setSelected} />
          </Show>

          <div
            class="rounded-2xl border border-white/10 bg-bg-secondary/50 overflow-hidden"
            style={{ 'border-left': `3px solid ${displayIsLive() ? '#f97316' : '#eab308'}` }}
          >
            <div
              class="flex items-center justify-between px-4 py-2.5 border-b border-white/10"
              style={{ background: `linear-gradient(90deg, ${displayIsLive() ? 'rgba(249,115,22,0.14)' : 'rgba(234,179,8,0.10)'}, transparent 70%)` }}
            >
              <div class="text-sm font-semibold text-text-primary flex items-center gap-2">
                <Show when={displayRound()} fallback="Round">
                  {(round) => (
                    <span class="flex items-center gap-1.5">
                      Round {round().number}
                      <CountryFlag code={flagCode(round().country)} />
                    </span>
                  )}
                </Show>
                <Show when={displayIsLive()}>
                  <LiveBadge />
                </Show>
              </div>
              <Show when={displayRound()?.endTs}>{(endTs) => <span class="text-xs text-text-muted">{formatRoundDate(endTs())}</span>}</Show>
            </div>

            <div class="h-64 sm:h-72">
              <GamesMap target={displayRound()?.target ?? null} field={mapField()} arcsForTop={3} />
            </div>

            {/* Live submitted/pending breakdown */}
            <Show when={displayIsLive() && active()}>
              {(live) => (
                <div class="flex items-center gap-4 px-4 py-2.5 border-t border-white/10 text-xs">
                  <span class="flex items-center gap-1.5 text-text-secondary">
                    <span class="w-2 h-2 rounded-full bg-accent-blue" /> {live().submitted} submitted
                  </span>
                  <span class="flex items-center gap-1.5 text-text-secondary">
                    <span class="w-2 h-2 rounded-full bg-accent-orange" /> {live().pending} pending
                  </span>
                </div>
              )}
            </Show>

            {/* Deep links into Analysis (target = the round shown above) */}
            <div class="grid grid-cols-2 gap-2 p-3 border-t border-white/10">
              <a
                href={displayRound() ? roundTargetLink(displayRound()!.target, toolLinkOptions()) : '#'}
                class="flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium bg-white/[0.04] text-text-secondary hover:text-text-primary hover:bg-white/[0.08] border border-white/10 transition-all"
              >
                Analyse · Target
              </a>
              <a
                href={displayRound() ? roundFieldLink(displayRound()!.target, deepLinkField(), toolLinkOptions()) : '#'}
                class="flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium bg-accent-yellow/15 text-accent-yellow hover:bg-accent-yellow/25 border border-accent-yellow/30 transition-all"
              >
                Analyse · Whole field
              </a>
            </div>
          </div>
          <p class="text-[11px] text-text-muted px-1">
            Pick a round to see its map, distances and points; "All" shows the season standings. "Analyse" opens the shown round in Analysis — just its target,
            in the setup you're in, or the whole field as a setup of its own.
          </p>
        </aside>
      </div>
    </div>
  );
}

function StandingsLoading(props: { progress: SeasonProgress | null }) {
  const pct = () => {
    const p = props.progress;
    if (!p || p.total === 0) return 0;
    return Math.round(((p.loaded + p.failed) / p.total) * 100);
  };
  return (
    <div class="py-10 space-y-3">
      <div class="flex items-center gap-3 text-sm text-text-secondary">
        <div class="w-5 h-5 border-2 border-accent-yellow border-t-transparent rounded-full animate-spin" />
        <span>
          Computing standings…
          <Show when={props.progress}>
            {(p) => (
              <>
                {' '}
                <span class="text-text-muted">
                  {p().loaded + p().failed}/{p().total} rounds
                </span>
              </>
            )}
          </Show>
        </span>
      </div>
      <div class="h-1.5 rounded-full bg-white/5 overflow-hidden">
        <div class="h-full bg-accent-yellow/70 transition-all duration-300" style={{ width: `${pct()}%` }} />
      </div>
    </div>
  );
}

export default SeasonPage;
