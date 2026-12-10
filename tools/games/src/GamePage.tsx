import { createDeferred, createEffect, createMemo, createSignal, For, Loading, Show } from 'solid-js';
import { useNavigate, useParams } from '@solidjs/router';
import { CountryFlag } from '@tpg-kit/ui';
import { Hero, SeasonCard, GamesMap, LiveBadge, type SeasonWinner, type MapField } from '@tpg-kit/widgets';
import { hasSeasonSheet } from '@tpg-kit/client';
import { flagCode, type Game } from '@tpg-kit/board';
import { siteApi } from '@tpg-kit/shell/api';
import { getColor } from '@tpg-kit/base';
import { usePageTitle } from '@tpg-kit/solid';
import { installedSite } from '@tpg-kit/shell';

const NO_GAMES: Game[] = [];
const NO_NAMES = new Map<string, string>();

export function GamePage() {
  const params = useParams();
  const navigate = useNavigate();
  const gameId = () => Number(params.id);

  // The page waits for these two under its <Loading>: the games (for this one's name) and the game's rounds.
  // A failure is caught here and warned about: without the list the game goes by its number, and without its
  // rounds the page stays empty.
  const games = createMemo(() =>
    siteApi().games.fetchGames().catch((e): Game[] => {
      console.warn('[games] the games failed to load:', e);
      return NO_GAMES;
    }),
  );
  const game = () => games().find(g => g.id === gameId());
  const summary = createMemo(() => {
    const id = gameId();
    return siteApi().games.loadGameSummary(id).catch(e => {
      console.warn(`[games] game ${id} failed to load:`, e);
      return null;
    });
  });

  // The tab's title doesn't wait for the list: "Game 3" until it has the name.
  const listedName = createDeferred(() => game()?.name, { loadingValue: undefined });
  usePageTitle(() => `${listedName() ?? `Game ${gameId()}`} · Games`, installedSite().name);

  // The live map fills in: ids until the names land, and no field until the active round does. Neither
  // holds the page.
  const names = createDeferred(() => siteApi().games.fetchPlayerNames(), { loadingValue: NO_NAMES });
  // Active-round field for the hero map (scored + pending) when a round is live.
  const activeData = createDeferred(
    () => {
      if (!summary()?.active) return null;
      const id = gameId();
      return siteApi().games.loadActiveRound(id).catch(e => {
        console.warn(`[games] game ${id}'s live round failed to load:`, e);
        return null;
      });
    },
    { loadingValue: null },
  );
  const liveMapField = createMemo<MapField[]>(() => {
    const d = activeData();
    if (!d) return [];
    const nm = names();
    const out: MapField[] = d.scored.map(s => ({
      coord: s.coord,
      place: s.place,
      name: nm.get(s.discordId) || s.discordId,
      points: s.points.total,
      distanceKm: s.distanceKm,
    }));
    for (const p of d.pendingList) {
      out.push({
        coord: { lat: p.latitude, lng: p.longitude },
        place: 0,
        pending: true,
        name: nm.get(p.player) || p.player,
      });
    }
    return out;
  });

  // Lazily compute each season's winner, one at a time to avoid a request storm.
  const [winners, setWinners] = createSignal<Record<number, SeasonWinner | null | undefined>>({});
  createEffect(
    () => ({ id: gameId(), seasons: summary()?.seasons ?? [] }),
    ({ id, seasons }) => {
      if (seasons.length <= 1) return;
      let cancelled = false;
      const ctrl = new AbortController();
      (async () => {
        for (const season of seasons) {
          if (cancelled) return;
          try {
            const w = await siteApi().games.loadWinner(id, season, ctrl.signal);
            if (!cancelled) setWinners(prev => ({ ...prev, [season]: w }));
          } catch {
            if (!cancelled) setWinners(prev => ({ ...prev, [season]: null }));
          }
        }
      })();
      return () => {
        cancelled = true;
        ctrl.abort();
      };
    },
  );

  // Single-season games go straight to the season page.
  const onlySeason = createMemo(() => {
    const s = summary();
    return s && s.seasons.length === 1 ? `/games/${gameId()}/seasons/${s.seasons[0]}` : null;
  });
  createEffect(onlySeason, href => {
    if (href) navigate(href, { replace: true });
  });

  return (
    <div class="h-full overflow-y-auto bg-bg-primary">
      {/* `on`: another game shows the line again, where the game before would be the wrong one to keep. No
          link leads from a game to another, but the history does (an entry more than one step back), and
          the router hands this same page the new id. */}
      <Loading on={gameId()} fallback={<div class="p-10 text-text-muted">Loading game…</div>}>
        <Show when={summary()}>
          {s => (
            <>
              <Hero
                backHref="/games"
                backLabel="All games"
                eyebrow="Game"
                title={game()?.name ?? `Game ${gameId()}`}
                subtitle={
                  <span>
                    {s().seasons.length} seasons · {s().roundsCount} rounds
                    <Show when={game()?.admDivisionName}>
                      {scope => <>{' '}· scope: {scope()}</>}
                    </Show>
                  </span>
                }
                right={<Show when={s().active}><LiveBadge /></Show>}
              />

              <div class="max-w-6xl mx-auto px-4 sm:px-6 py-6 space-y-8">
                {/* Live round spotlight */}
                <Show when={s().active}>
                  {active => (
                    <div
                      class="rounded-2xl border border-white/10 bg-bg-secondary/50 overflow-hidden"
                      style={{ 'border-left': '3px solid #f97316' }}
                    >
                      <div
                        class="flex items-center justify-between px-4 py-3 border-b border-white/10"
                        style={{ background: 'linear-gradient(90deg, rgba(249,115,22,0.14), transparent 70%)' }}
                      >
                        <div class="flex items-center gap-2">
                          <LiveBadge />
                          <span class="text-sm font-semibold text-text-primary flex items-center gap-1.5">
                            Round {active().number} <CountryFlag code={flagCode(active().country)} />
                          </span>
                        </div>
                        <a
                          href={`/games/${gameId()}/seasons/${active().season}`}
                          class="text-xs text-accent-yellow hover:underline"
                        >
                          Open season {active().season} →
                        </a>
                      </div>
                      <div class="h-64 sm:h-80">
                        <GamesMap target={active().target} field={liveMapField()} arcsForTop={3} />
                      </div>
                    </div>
                  )}
                </Show>

                {/* Seasons */}
                <div>
                  <h2 class="text-sm font-semibold uppercase tracking-wider text-text-muted mb-3">Seasons</h2>
                  <div class="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                    <For each={s().seasons}>
                      {(season, i) => (
                        <SeasonCard
                          href={`/games/${gameId()}/seasons/${season}`}
                          season={season}
                          rounds={s().rounds.filter(r => r.season === season).length}
                          active={s().active?.season === season}
                          winner={winners()[season]}
                          estimate={!hasSeasonSheet(gameId(), season)}
                          accent={getColor(i())}
                        />
                      )}
                    </For>
                  </div>
                </div>
              </div>
            </>
          )}
        </Show>
      </Loading>
    </div>
  );
}

export default GamePage;
