import type { JSX } from '@solidjs/web';
import { createMemo, createResource, For, onMount, Show, Suspense } from 'solid-js';
import { A, useLocation } from '@solidjs/router';
import { Hero, GameCard, OverviewCard, Stat, LiveBadge, SoonBadge, PreGamePanel, SubmissionTag, type SubStatus } from '@tpg-kit/widgets';
import { CountryFlag, FlagName, splitFlags } from '@tpg-kit/ui';
import { communityBoardsByServer, type CommunityBoard } from '@tpg-kit/client';
import type { Game } from '@tpg-kit/board';
import { siteApi } from '@tpg-kit/shell/api';
import { isTargetOnly, type LeaderboardSnapshot } from '@tpg-kit/board';
import { fieldStandings, gauntletLive, survivalOf } from '@tpg-kit/board';
import { hasGuildData, isInServer, isAuthenticated, currentUser } from '@tpg-kit/shell/auth';
import { myAliases } from '@tpg-kit/shell/aliases';
import { getColor } from '@tpg-kit/base';
import { usePageTitle } from '@tpg-kit/solid';
import { installedSite, link } from '@tpg-kit/shell';

/** Lowercased set of the user's own names: their Discord handle + in-game aliases.
 *  This is how we recognise them in name-based community boards (canonical =
 *  Discord handle). */
function myNameSet(): Set<string> {
  const s = new Set<string>();
  const u = currentUser()?.username;
  if (u) s.add(u.trim().toLowerCase());
  for (const a of myAliases()) s.add(a.trim().toLowerCase());
  return s;
}

/** Is the user a competitor on this board? (by name / alias) */
function boardMember(snap: LeaderboardSnapshot | null, names: Set<string>): boolean {
  if (!snap || names.size === 0) return false;
  return snap.competitors.some((c) => names.has(c.name.trim().toLowerCase()));
}

/** The user's submission status for a board's current (live) round. */
function boardSubmission(snap: LeaderboardSnapshot | null, names: Set<string>): SubStatus {
  if (!snap || names.size === 0) return 'none';
  const last = snap.rounds[snap.rounds.length - 1];
  // A round with only its target says nothing about who has played.
  if (!last || !last.live || isTargetOnly(last)) return 'none';
  const inRound = last.rows.some(
    (r) => (r.players ?? []).some((p) => names.has(p.trim().toLowerCase())) || (r.name ? names.has(r.name.trim().toLowerCase()) : false),
  );
  return inRound ? 'submitted' : 'missing';
}

/** Loads one game's summary + player count independently so the grid paints fast.
 *  In "mine" mode it also resolves the user's current-round submission status. */
function GameCardLoader(props: { game: Game; accent: string; mineMode?: boolean }) {
  const [summary] = createResource(
    () => props.game.id,
    (id) => siteApi().games.loadGameSummary(id),
  );
  const [players] = createResource(
    () => props.game.id,
    (id) => siteApi().games.loadPlayerCount(id),
  );
  const [active] = createResource(
    () => (props.mineMode ? props.game.id : undefined),
    (id) =>
      siteApi()
        .games.loadActiveRound(id)
        .catch(() => null),
  );
  const submission = (): SubStatus => {
    if (!props.mineMode) return 'none';
    const a = active();
    const id = currentUser()?.discord_id;
    if (!a || !id) return 'none';
    const did = a.scored.some((s) => s.discordId === id) || a.pendingList.some((p) => p.player === id);
    return did ? 'submitted' : 'missing';
  };

  return (
    <Show when={summary()} fallback={<CardSkeleton />}>
      <GameCard
        game={props.game}
        seasons={summary()!.seasons.length}
        season={summary()!.seasons[0]}
        rounds={summary()!.roundsCount}
        active={summary()!.active}
        players={players()}
        accent={props.accent}
        submission={submission()}
      />
    </Show>
  );
}

function CardSkeleton() {
  return (
    <div class="rounded-2xl border border-white/10 bg-bg-secondary/40 p-5 animate-pulse">
      <div class="h-5 w-32 bg-white/10 rounded mb-4" />
      <div class="h-14 bg-white/5 rounded-xl" />
    </div>
  );
}

/** One source of games — a labelled section wrapping a card grid. */
function SourceGroup(props: { name: string; note?: string; noteHref?: string; children: JSX.Element }) {
  return (
    <section>
      <div class="flex items-baseline gap-2.5 mb-3">
        <h2 class="text-sm font-semibold uppercase tracking-wider text-text-secondary">{props.name}</h2>
        <Show when={props.note}>
          <Show when={props.noteHref} fallback={<span class="text-xs text-text-muted">{props.note}</span>}>
            <a
              href={props.noteHref}
              target="_blank"
              rel="noopener noreferrer"
              class="text-xs text-text-muted hover:text-text-primary underline decoration-dotted underline-offset-2 transition-colors"
            >
              {props.note}
            </a>
          </Show>
        </Show>
      </div>
      <div class="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">{props.children}</div>
    </section>
  );
}

/** Community leaderboard, styled exactly like the official game cards: title +
 *  LIVE, format chip + season, a 3-stat strip (playing / leader-or-left /
 *  rounds) and a "Now playing Round N 🇯🇵" footer. The snapshot is loaded once
 *  by the parent and passed in (so membership can be computed for the "mine"
 *  filter without a double fetch). */
function CommunityBoardCard(props: { board: CommunityBoard; snapshot: LeaderboardSnapshot | null; loading: boolean; submission?: SubStatus }) {
  const snap = () => props.snapshot;
  const stats = createMemo(() => {
    const s = snap();
    if (!s) return null;
    const st = fieldStandings(s);
    const base = { players: s.competitors.length, rounds: s.rounds.length };
    const finished = s.status === 'final';
    if (st?.kind === 'gauntlet') {
      const alive = st.rows.filter((row) => survivalOf(row, gauntletLive(s, st)) !== 'eliminated');
      // A concluded gauntlet celebrates its survivor; a running one counts them.
      if (finished) {
        return { ...base, mid: { value: (alive[0] ?? st.rows[0])?.name ?? '—', label: 'Winner', isName: true } };
      }
      return { ...base, mid: { value: String(alive.length), label: 'Left', isName: false } };
    }
    // A shared first place names everyone on it.
    const top = st ? st.rows.filter((row) => row.rank === st.rows[0]?.rank) : [];
    const leaders = top.length <= 2 ? top.map((row) => row.name).join(' & ') : `${top[0].name} +${top.length - 1}`;
    return {
      ...base,
      mid: { value: leaders || '—', label: top.length > 1 ? (finished ? 'Joint winners' : 'Joint leaders') : finished ? 'Winner' : 'Leader', isName: true },
    };
  });
  const showSub = () => props.submission && props.submission !== 'none';
  /** Live but round 1 hasn't been played yet → "Soon", not "Live". */
  const notStarted = () => snap()?.status === 'live' && snap()!.rounds.length === 0;

  /** The committed first draw, as a local "Sat 26 Jul, 20:00" (Fair Draw boards). */
  const firstDrawAt = () => {
    const iso = snap()?.upcoming?.drawTimeUtc;
    const ms = iso ? Date.parse(iso) : NaN;
    if (!Number.isFinite(ms)) return null;
    return new Date(ms).toLocaleString(undefined, {
      weekday: 'short',
      day: 'numeric',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
    });
  };

  /** The board's in-progress round (the last one, when marked live). */
  const liveRound = () => {
    const s = snap();
    const last = s?.rounds[s.rounds.length - 1];
    return last?.live ? last : null;
  };
  /** Flag of the live round's area — target location when baked, else the
   *  round leader's (locations lead with a flag emoji: "🇯🇵 Japan"). */
  const roundFlag = () => {
    const r = liveRound();
    const loc = r?.targets[0]?.location ?? r?.rows[0]?.location;
    if (!loc) return undefined;
    const seg = splitFlags(loc)?.find((s) => s.flag);
    return seg?.flag ? seg.code : undefined;
  };

  const season = () => snap()?.season ?? props.board.season;

  return (
    <Show when={!(props.loading && !props.snapshot)} fallback={<CardSkeleton />}>
      <OverviewCard
        href={link('boards:board', { slug: props.board.slug })}
        // The host's own game colour (baked into the snapshot) wins; the
        // hand-curated registry accent is the fallback for boards without one.
        accent={snap()?.accent ?? props.board.accent}
        title={props.board.title}
        format={snap()?.format.label ?? props.board.format}
        meta={season() != null ? `Season ${season()}` : undefined}
        badge={
          snap()?.status === 'live' || showSub() ? (
            <div class="flex items-center gap-1.5">
              <Show when={showSub()}>
                <SubmissionTag status={props.submission!} />
              </Show>
              <Show when={notStarted()}>
                <SoonBadge />
              </Show>
              <Show when={snap()?.status === 'live' && !notStarted()}>
                <LiveBadge />
              </Show>
            </div>
          ) : undefined
        }
        strip={
          // Nothing played yet: a leader, a round count and standings would all be
          // made up, so the card shows the roster instead.
          notStarted() ? (
            <PreGamePanel roster={snap()?.competitors ?? []} />
          ) : (
            <div class="flex items-center justify-around py-3 rounded-xl bg-white/[0.03] border border-white/5">
              <Stat value={stats()?.players ?? '—'} label="Playing" />
              <div class="w-px h-8 bg-white/10" />
              <Stat
                value={stats()?.mid.isName ? <FlagName text={String(stats()!.mid.value)} /> : (stats()?.mid.value ?? '—')}
                label={stats()?.mid.label ?? 'Leader'}
              />
              <div class="w-px h-8 bg-white/10" />
              <Stat value={stats()?.rounds ?? '—'} label="Rounds" />
            </div>
          )
        }
        footer={
          notStarted() ? (
            <div class="mt-4 flex items-center gap-2 text-xs text-text-secondary">
              <Show when={firstDrawAt()} fallback={<span class="text-text-muted">The first round hasn't been drawn yet</span>}>
                <span class="text-text-muted">First draw</span>
                <span class="font-medium text-text-primary truncate">{firstDrawAt()}</span>
              </Show>
            </div>
          ) : liveRound() ? (
            <div class="mt-4 flex items-center gap-2 text-xs text-text-secondary">
              <span class="text-text-muted">Now playing</span>
              <span class="font-medium text-text-primary flex items-center gap-1.5">
                Round {liveRound()!.index} <Show when={roundFlag()}>{(c) => <CountryFlag code={c()} />}</Show>
              </span>
            </div>
          ) : undefined
        }
      />
    </Show>
  );
}

/** All / My games segmented control (links, so each view is a real URL). */
function ModeToggle(props: { mine: boolean }) {
  const seg = (active: boolean) =>
    `px-3 py-1.5 rounded-md text-sm font-medium transition-colors ${
      active ? 'bg-accent-blue text-white shadow-sm' : 'text-text-secondary hover:text-text-primary'
    }`;
  return (
    <div class="inline-flex rounded-lg border border-white/10 bg-bg-secondary/50 p-0.5">
      <A href="/games" class={seg(!props.mine)}>
        All games
      </A>
      <A href="/games/mine" class={seg(props.mine)}>
        My games
      </A>
    </div>
  );
}

export function GamesOverview() {
  const location = useLocation();
  const mineMode = () => location.pathname === '/games/mine';
  usePageTitle(() => (mineMode() ? 'My Games' : 'Games'), installedSite().name);

  const [games] = createResource(() => siteApi().games.fetchGames());

  // The user's identity across games: official game ids (by Discord id) + their
  // names (handle + aliases) for the name-based community boards.
  const me = () => (isAuthenticated() ? (currentUser()?.discord_id ?? null) : null);
  const [myGameIds] = createResource(me, async (id) => new Set((await siteApi().games.fetchUserSubmissions(id)).map((s) => s.game)));
  const myNames = createMemo(() => (isAuthenticated() ? myNameSet() : new Set<string>()));

  // The community boards come from the Worker's moderated Games directory
  // (hosts request a listing; I approve on /admin). The localStorage cache
  // paints instantly; the fetch refreshes it in the background.
  const [boards] = createResource(() => siteApi().games.fetchCommunityBoards(), { initialValue: siteApi().games.cachedCommunityBoards() });

  // Every community board's snapshot, loaded once, so we can both render the
  // cards and compute "am I in this board" for the filter without a double
  // fetch. Incremental: when the directory answer lands after the cached list,
  // only slugs we haven't fetched yet are loaded.
  const [boardSnaps] = createResource<Map<string, LeaderboardSnapshot | null>, CommunityBoard[]>(boards, async (list, { value }) => {
    const map = new Map<string, LeaderboardSnapshot | null>(value ?? []);
    const missing = list.filter((b) => !map.has(b.slug));
    const results = await Promise.all(missing.map((b) => siteApi().leaderboards.loadSnapshot(b.slug)));
    missing.forEach((b, i) => {
      const r = results[i];
      map.set(b.slug, r.status === 'ok' ? r.snapshot : null);
    });
    return map;
  });

  // The official games come from travelpicsgame.com and are public — they're the
  // page's backbone and stay visible to everyone, signed in or not.
  const officialGames = createMemo(() => games() ?? []);

  // Community boards, by contrast, are scoped to the Discord servers you're in:
  // a board from a server you're not in simply isn't yours to see. Until we know
  // your servers there's nothing to scope by, so none are shown — that's what
  // makes signing in the price of admission for everything beyond TravelPicsGame.
  const communityGroups = createMemo(() => {
    if (!hasGuildData()) return [];
    // Live boards first within each group (stable, so the directory's
    // featured-first ordering holds inside the live/finished buckets). The
    // loaded snapshot is the freshest status; the directory entry covers the
    // not-yet-loaded gap.
    const snaps = boardSnaps();
    const isLive = (b: CommunityBoard) => (snaps?.get(b.slug)?.status ?? b.status) === 'live';
    return communityBoardsByServer((boards() ?? []).filter((b) => isInServer(b.server))).map((g) => ({
      ...g,
      boards: [...g.boards].sort((a, b) => Number(isLive(b)) - Number(isLive(a))),
    }));
  });

  /** Nothing to show under community boards, and a reason worth explaining. */
  const communityPrompt = createMemo<'signIn' | 'noServers' | null>(() => {
    if (mineMode() || communityGroups().length > 0) return null;
    return hasGuildData() ? 'noServers' : 'signIn';
  });

  // ── "Mine" filters ──
  const officialShown = createMemo(() => {
    const gs = officialGames();
    if (!mineMode()) return gs;
    const ids = myGameIds();
    return ids ? gs.filter((g) => ids.has(g.id)) : [];
  });
  const communityGroupsShown = createMemo(() => {
    const groups = communityGroups();
    if (!mineMode()) return groups;
    const snaps = boardSnaps();
    if (!snaps) return [];
    const names = myNames();
    return groups.map((g) => ({ ...g, boards: g.boards.filter((b) => boardMember(snaps.get(b.slug) ?? null, names)) })).filter((g) => g.boards.length > 0);
  });

  const mineLoading = () => mineMode() && (games.loading || myGameIds.loading || boardSnaps.loading);
  const mineEmpty = () => mineMode() && !mineLoading() && officialShown().length === 0 && communityGroupsShown().length === 0;

  onMount(() => {
    const ric = (
      window as unknown as {
        requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => void;
      }
    ).requestIdleCallback;
    if (ric) ric(() => siteApi().games.prefetchGamesData(), { timeout: 3000 });
    else setTimeout(() => siteApi().games.prefetchGamesData(), 1500);
  });

  return (
    <div class="h-full overflow-y-auto bg-bg-primary">
      <Hero
        title={mineMode() ? 'My games' : 'Games'}
        subtitle={
          mineMode()
            ? "The games and boards you play — and whether you've submitted the current round."
            : 'Live standings, seasons and rounds across the games I track — more on the way.'
        }
        right={
          <Show when={isAuthenticated()}>
            <ModeToggle mine={mineMode()} />
          </Show>
        }
      />

      <div class="max-w-6xl mx-auto px-4 sm:px-6 py-6 space-y-8">
        {/* Signed-out prompt for the mine view */}
        <Show when={mineMode() && !isAuthenticated()}>
          <div class="rounded-2xl border border-dashed border-white/15 bg-bg-secondary/40 p-8 text-center">
            <h2 class="text-base font-semibold text-text-primary">Sign in to see your games</h2>
            <p class="text-sm text-text-secondary mt-1">Connect Discord and I'll filter this to the games and boards you play.</p>
          </div>
        </Show>

        <Show when={!mineMode() || isAuthenticated()}>
          <Show when={mineEmpty()}>
            <div class="py-16 text-center text-text-muted text-sm">You're not in any tracked games yet — submit to a round and it'll show up here.</div>
          </Show>

          {/* TravelPicsGame — official games. Hidden in mine-mode when you're in none. */}
          <Show when={!mineMode() || officialShown().length > 0 || mineLoading()}>
            <SourceGroup name="TravelPicsGame" note="travelpicsgame.com" noteHref="https://travelpicsgame.com">
              <Suspense
                fallback={
                  <>
                    <CardSkeleton />
                    <CardSkeleton />
                    <CardSkeleton />
                  </>
                }
              >
                <Show
                  when={games() && games()!.length > 0}
                  fallback={
                    <Show when={!games.loading && !mineMode()}>
                      <div class="sm:col-span-2 lg:col-span-3 text-center py-10 text-text-muted">Couldn't load games right now. Try again in a moment.</div>
                    </Show>
                  }
                >
                  <For each={officialShown()}>{(game, i) => <GameCardLoader game={game} accent={getColor(i())} mineMode={mineMode()} />}</For>
                </Show>
              </Suspense>
            </SourceGroup>
          </Show>

          {/* Community boards, grouped by Discord server — only your servers'. */}
          <For each={communityGroupsShown()}>
            {(group) => (
              <SourceGroup name={`${group.server} Community`}>
                <For each={group.boards}>
                  {(board) => (
                    <CommunityBoardCard
                      board={board}
                      snapshot={boardSnaps()?.get(board.slug) ?? null}
                      loading={boardSnaps.loading}
                      submission={mineMode() ? boardSubmission(boardSnaps()?.get(board.slug) ?? null, myNames()) : undefined}
                    />
                  )}
                </For>
              </SourceGroup>
            )}
          </For>

          {/* Why the community section is empty — otherwise the page just looks
              broken to anyone who hasn't connected Discord. */}
          <Show when={communityPrompt()}>
            {(kind) => (
              <div class="rounded-2xl border border-dashed border-white/15 bg-bg-secondary/40 p-8 text-center">
                <Show
                  when={kind() === 'signIn'}
                  fallback={
                    <>
                      <h2 class="text-base font-semibold text-text-primary">No community boards yet</h2>
                      <p class="text-sm text-text-secondary mt-1">
                        Nobody in your Discord servers is running a board here yet. Host one and it'll show up for everyone in the server.
                      </p>
                    </>
                  }
                >
                  <h2 class="text-base font-semibold text-text-primary">Sign in to see community boards</h2>
                  <p class="text-sm text-text-secondary mt-1">
                    Community boards belong to their Discord servers, so I need to know which ones you're in before I can show them.
                  </p>
                </Show>
              </div>
            )}
          </Show>
        </Show>
      </div>
    </div>
  );
}

export default GamesOverview;
