import { For, Show, Suspense, createMemo, createResource, createSignal, createEffect, onCleanup } from 'solid-js';
import { Navigate, useParams } from '@solidjs/router';
import { CountryFlag } from '@tpg-kit/ui';
import { Hero, SeasonCard, GamesMap, LiveBadge, type SeasonWinner, type MapField } from '@tpg-kit/widgets';
import { hasSeasonSheet } from '@tpg-kit/client';
import { flagCode } from '@tpg-kit/board';
import { siteApi } from '@tpg-kit/shell/api';
import { getColor } from '@tpg-kit/base';
import { usePageTitle } from '@tpg-kit/solid';
import { installedSite } from '@tpg-kit/shell';

export function GamePage() {
  const params = useParams();
  const gameId = () => Number(params.id);

  const [games] = createResource(() => siteApi().games.fetchGames());
  const game = () => games()?.find(g => g.id === gameId());

  usePageTitle(() => `${game()?.name ?? `Game ${gameId()}`} · Games`, installedSite().name);
  const [names] = createResource(() => siteApi().games.fetchPlayerNames());
  const [summary] = createResource(gameId, id => siteApi().games.loadGameSummary(id));

  // Active-round field for the hero map (scored + pending) when a round is live.
  const [activeData] = createResource(
    () => (summary()?.active ? gameId() : null),
    g => siteApi().games.loadActiveRound(g),
  );
  const liveMapField = createMemo<MapField[]>(() => {
    const d = activeData();
    if (!d) return [];
    const nm = names();
    const out: MapField[] = d.scored.map(s => ({
      coord: s.coord,
      place: s.place,
      name: nm?.get(s.discordId) || s.discordId,
      points: s.points.total,
      distanceKm: s.distanceKm,
    }));
    for (const p of d.pendingList) {
      out.push({
        coord: { lat: p.latitude, lng: p.longitude },
        place: 0,
        pending: true,
        name: nm?.get(p.player) || p.player,
      });
    }
    return out;
  });

  // Lazily compute each season's winner, one at a time to avoid a request storm.
  const [winners, setWinners] = createSignal<Record<number, SeasonWinner | null | undefined>>({});
  createEffect(() => {
    const s = summary();
    if (!s || s.seasons.length <= 1) return;
    let cancelled = false;
    const ctrl = new AbortController();
    (async () => {
      for (const season of s.seasons) {
        if (cancelled) return;
        try {
          const w = await siteApi().games.loadWinner(gameId(), season, ctrl.signal);
          if (!cancelled) setWinners(prev => ({ ...prev, [season]: w }));
        } catch {
          if (!cancelled) setWinners(prev => ({ ...prev, [season]: null }));
        }
      }
    })();
    onCleanup(() => {
      cancelled = true;
      ctrl.abort();
    });
  });

  return (
    <div class="h-full overflow-y-auto bg-bg-primary">
      <Suspense fallback={<div class="p-10 text-text-muted">Loading game…</div>}>
        {/* Single-season games go straight to the season page. */}
        <Show when={summary() && summary()!.seasons.length === 1}>
          <Navigate href={`/games/${gameId()}/seasons/${summary()!.seasons[0]}`} />
        </Show>

        <Show when={summary()}>
          <Hero
            backHref="/games"
            backLabel="All games"
            eyebrow="Game"
            title={game()?.name ?? `Game ${gameId()}`}
            subtitle={
              <span>
                {summary()!.seasons.length} seasons · {summary()!.roundsCount} rounds
                <Show when={game()?.admDivisionName}>
                  {' '}· scope: {game()!.admDivisionName}
                </Show>
              </span>
            }
            right={<Show when={summary()!.active}><LiveBadge /></Show>}
          />

          <div class="max-w-6xl mx-auto px-4 sm:px-6 py-6 space-y-8">
            {/* Live round spotlight */}
            <Show when={summary()!.active}>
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
                <For each={summary()!.seasons}>
                  {(season, i) => (
                    <SeasonCard
                      href={`/games/${gameId()}/seasons/${season}`}
                      season={season}
                      rounds={summary()!.rounds.filter(r => r.season === season).length}
                      active={!!summary()!.active && summary()!.active!.season === season}
                      winner={winners()[season]}
                      estimate={!hasSeasonSheet(gameId(), season)}
                      accent={getColor(i())}
                    />
                  )}
                </For>
              </div>
            </div>
          </div>
        </Show>
      </Suspense>
    </div>
  );
}

export default GamePage;
