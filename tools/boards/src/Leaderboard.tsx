// Standalone public leaderboard at /leaderboard/:slug.
//
// A pure renderer of a baked LeaderboardSnapshot fetched from the Worker: it
// never touches the host stores, and every scored round is shown as published.
// The one thing worked out here is the round in play, a list of posts folded
// in by the Host tool's own engine (lib/leaderboard/live.ts). Full-bleed (the
// app nav is suppressed for this route).
//
// Phase 1 scope: Standard + Gauntlet formats, real data only, map-first.
// Tabs — Overview (mode-aware scoreboard with expandable rows), Rounds (the
// competition round by round), Table (full results matrix), Map (rounds +
// geography), Players (individual stats), Head to head (coverage duel),
// Seeds and the 5K tracker.

import { createEffect, createMemo, createSignal, lazy, Match, on, onCleanup, onMount, Show, Suspense, Switch } from 'solid-js';
import { useParams, useNavigate } from '@solidjs/router';
import { Tabs } from '@tpg-kit/ui';
import { AuthGate, installedSite } from '@tpg-kit/shell';
import { accessToken, ensureFreshToken } from '@tpg-kit/shell/auth';
import { usePageTitle } from '@tpg-kit/solid';
import { toYaml } from '@tpg-kit/scoring';
import { downloadFile } from '@tpg-kit/browser';
import type { LoadResult } from '@tpg-kit/client';
import { siteApi } from '@tpg-kit/shell/api';
import { foldLiveRound } from '@tpg-kit/board';
import type { BoardDenial } from '@tpg-kit/client';
import { demoSnapshot, demoLiveFeed, isDemoSnapshot, demoPins } from './demo-fixtures';
import { computeFieldStrength, type FieldPlayers, type FieldState } from '@tpg-kit/board';
import { initWasm } from '@tpg-kit/geo-wasm';
import { fetchPlayers, fetchSubmissions } from '@tpg-kit/shell/sources';
import { initTracker } from '@tpg-kit/shell/tracker';
import { loadOverrides } from '@tpg-kit/browser/players';
import { readField, writeField, COOLDOWN_MS } from '@tpg-kit/browser/caches';
import { BOARD_TABS, type LeaderboardSnapshot } from '@tpg-kit/board';
import { boardPageTitle } from '@tpg-kit/board';
import { OverviewTab } from './leaderboard/OverviewTab';
import { RoundsTab } from './leaderboard/RoundsTab';
import { TableTab } from './leaderboard/TableTab';
import { HeadToHeadTab } from './leaderboard/HeadToHeadTab';
import { UpcomingDrawBanner } from './leaderboard/UpcomingDrawBanner';
import { MapTab } from './leaderboard/MapTab';
import { PlayersTab } from './leaderboard/PlayersTab';
import { SeedsTab } from './leaderboard/SeedsTab';
import { FiveKTab } from './leaderboard/FiveKTab';
import { RulesTab } from './leaderboard/RulesTab';
// The Scoring page (rule cards, charts, the sandbox) loads when it's opened.
const ScoringTab = lazy(() => import('./leaderboard/ScoringTab').then(m => ({ default: m.ScoringTab })));
import { BoardFiveK, DiscordJoinLink } from './leaderboard/parts';
import { LiveStrip } from './leaderboard/LiveStrip';
import { useLiveBoard } from './leaderboard/useLiveBoard';
import { BOARD_SCORING } from './scoring-options';
import { engineNote } from './engine-note';
import '@tpg-kit/widgets/leaderboard.css';

/** The tabs that show the round in play, and so its one line of explanation. */
const LIVE_STRIP_TABS = new Set(['overview', 'rounds', 'table', 'map', 'players']);

/** The field strength's player data: the site's player source and the roster's saved matches (read when the run asks). */
const FIELD_PLAYERS: FieldPlayers = {
  load: async () => { await initTracker(); return fetchPlayers(); },
  submissions: id => fetchSubmissions(id),
  get overrides() { return loadOverrides(); },
};

function relativeTime(ms: number): string {
  const diff = Date.now() - ms;
  const min = 60_000, hr = 60 * min, day = 24 * hr;
  if (diff < min) return 'just now';
  if (diff < hr) return `${Math.round(diff / min)}m ago`;
  if (diff < day) return `${Math.round(diff / hr)}h ago`;
  return `${Math.round(diff / day)}d ago`;
}

export function Leaderboard() {
  const params = useParams<{ slug: string; tab?: string; sub?: string }>();
  const navigate = useNavigate();
  const [state, setState] = createSignal<LoadResult | { status: 'loading' }>({ status: 'loading' });

  // What the host published, exactly as they published it.
  const published = createMemo<LeaderboardSnapshot | null>(() => {
    const s = state();
    return s.status === 'ok' ? s.snapshot : null;
  });

  // The round in play: only ever a list of posts, scored here in the browser.
  const live = useLiveBoard({
    published,
    readFeed: async () => (installedSite().dev === true ? demoLiveFeed(params.slug) : null) ?? siteApi().leaderboards.loadLiveFeed(params.slug),
    readVersion: async () => {
      const board = published();
      return board && isDemoSnapshot(board) ? null : siteApi().leaderboards.loadBoardVersion(params.slug);
    },
    onBoardChanged: async () => {
      const next = await siteApi().leaderboards.loadSnapshot(params.slug);
      if (next.status === 'ok') setState(next);
    },
  });

  // What's on screen: the published board with the round in play folded in.
  const snapshot = createMemo<LeaderboardSnapshot | null>(() => {
    const board = published();
    return board ? foldLiveRound(board, live.feed(), BOARD_SCORING) : null;
  });

  // The board's pages, from the shared registry, minus anything the host hid at
  // publish time. The Rules tab additionally needs published rules (markdown or
  // a doc link), and Scoring needs the published scoring rules (boards from
  // before that page existed don't carry them). The 5K tracker shows a "no 5Ks yet" state on boards without a
  // sub-100 m hit so it stays discoverable — unless the host hid it.
  const hiddenTabs = createMemo(() => new Set(snapshot()?.hiddenTabs ?? []));
  const tabs = createMemo(() =>
    BOARD_TABS.filter(t => !hiddenTabs().has(t.id)
      && (t.id !== 'rules' || !!snapshot()?.rules)
      && (t.id !== 'scoring' || !!snapshot()?.scoring))
  );

  // D48: on a board another engine scored, scores whose replay differs show no breakdown;
  // one line under the tab bar, on every tab, says why (engine-note.ts).
  const engineLine = createMemo(() => {
    const board = snapshot();
    return board ? engineNote(board) : null;
  });

  // The active tab lives in the URL (/leaderboard/:slug/:tab) so it's linkable
  // and the browser back/forward buttons move between tabs. Overview is the
  // bare /:slug; an unknown, hidden or not-yet-available tab falls back to the
  // first visible page.
  const activeTab = createMemo(() => {
    const list = tabs();
    const t = params.tab ?? 'overview';
    return list.some(x => x.id === t) ? t : (list[0]?.id ?? 'overview');
  });
  function setActiveTab(id: string) {
    navigate(id === 'overview' ? `/leaderboard/${params.slug}` : `/leaderboard/${params.slug}/${id}`);
  }

  // The expanded map is its own URL (/map/full) — linkable, and Esc/close is a
  // history step back to the normal map rather than lost UI state.
  const mapExpanded = createMemo(() => activeTab() === 'map' && params.sub === 'full');
  function setMapExpanded(full: boolean) {
    navigate(`/leaderboard/${params.slug}/map${full ? '/full' : ''}`);
  }

  // The 5K map gets the same linkable focus mode (/fivek/full).
  const fivekExpanded = createMemo(() => activeTab() === 'fivek' && params.sub === 'full');
  function setFivekExpanded(full: boolean) {
    navigate(`/leaderboard/${params.slug}/fivek${full ? '/full' : ''}`);
  }

  // Deep-link: clicking a player name anywhere jumps to their profile. Inert
  // when the host hid the Players tab (CSS neutralizes the links; this guards
  // anything it misses).
  const [pendingPlayer, setPendingPlayer] = createSignal<string | null>(null);
  function goToPlayer(key: string) {
    if (hiddenTabs().has('players')) return;
    setPendingPlayer(key);
    setActiveTab('players');
  }
  // Deep-link: clicking a round jumps to it on the Map — same deal.
  const [pendingRound, setPendingRound] = createSignal<number | null>(null);
  function goToRound(index: number) {
    if (hiddenTabs().has('map')) return;
    setPendingRound(index);
    setActiveTab('map');
  }

  onMount(async () => {
    // The combined-rounds KML lives on the API host at /leaderboards/{slug}.kml,
    // but a user will naturally append ".kml" to this board's URL. Rather than try
    // to render "{slug}.kml" as a board (which fetches XML and blows up on JSON
    // parse), fetch the KML (signed in: a board published to a server only
    // answers its members), hand it over as a download, and show the board.
    if (params.slug.toLowerCase().endsWith('.kml')) {
      const slug = params.slug.slice(0, -4);
      try {
        const kml = await siteApi().leaderboards.getKml(slug, await ensureFreshToken());
        if (kml) downloadFile(kml, `${slug}.kml`, 'application/vnd.google-earth.kml+xml');
      } catch {
        // The board load below says why (not found, members only, …).
      }
      navigate(`/leaderboard/${slug}`, { replace: true });
      setState(await siteApi().leaderboards.loadSnapshot(slug));
      return;
    }

    // Dev-only demo snapshots for design iteration (no Worker / publish needed).
    if (installedSite().dev === true) {
      const demo = demoSnapshot(params.slug);
      if (demo) {
        setState({ status: 'ok', snapshot: demo });
        return;
      }
    }
    setState(await siteApi().leaderboards.loadSnapshot(params.slug));
  });

  async function retry() {
    setState({ status: 'loading' });
    setState(await siteApi().leaderboards.loadSnapshot(params.slug));
  }

  // A members-only board refused you: signing in (or reconnecting) in place
  // changes the token, so look again with it.
  createEffect(on(accessToken, () => {
    if (state().status === 'denied') void retry();
  }, { defer: true }));

  // Same title the link preview writes (functions/leaderboard/[[path]].ts), so
  // the browser tab and the card someone pasted in Discord agree.
  usePageTitle(() => {
    const title = snapshot()?.title;
    return title ? boardPageTitle(title, activeTab()) : 'Leaderboard';
  }, installedSite().name);

  // Hidden recovery hatch: expose `yaml()` in the console (no UI) so the baked
  // snapshot this page is rendering can be pulled back out as a file — a backup
  // for a host who only still has the published board. The snapshot has every
  // round (targets + results + standings + stats), though not the raw host
  // context (no submissions bodies / generation settings). Scoped to this route:
  // attached on mount, removed on cleanup.
  function downloadYaml(): string {
    const snap = published();
    if (!snap) { console.warn('[tpg] No leaderboard loaded yet — try again once it has rendered.'); return 'not ready'; }
    const slug = (snap.title || params.slug).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'leaderboard';
    downloadFile('# TPG public leaderboard snapshot\n' + toYaml(snap) + '\n', `tpg-board-${slug}.yaml`, 'text/yaml');
    return `Downloading tpg-board-${slug}.yaml`;
  }
  onMount(() => {
    (window as unknown as { yaml: () => string }).yaml = downloadYaml;
    console.info('[tpg] Tip: run yaml() to download this board as a YAML file.');
  });
  onCleanup(() => {
    if ((window as unknown as { yaml?: () => string }).yaml === downloadYaml) {
      delete (window as unknown as { yaml?: () => string }).yaml;
    }
  });

  // Coverage strength/seed analysis — computed once, lazily, the first time the
  // Players, Seeds or Head-to-head tab is opened (it fetches sheets / is
  // CPU-heavy). Shared by all three so we never run it twice.
  //
  // To make the board feel instant, the last run is cached in IndexedDB per
  // board: on revisit we show it immediately and only re-run in the background.
  // The background run is skipped entirely when the cache is fresh — same board
  // version (generatedAt) AND younger than the cooldown — so navigating around
  // doesn't re-simulate every time.
  const [field, setField] = createSignal<FieldState>({ status: 'idle' });
  let fieldStarted = false;
  async function startField(snap: LeaderboardSnapshot) {
    if (fieldStarted) return;
    fieldStarted = true;

    const slug = params.slug;
    let showingCache = false;
    const cached = await readField(slug).catch(() => null);
    if (cached?.fs) {
      // Show the cached result right away (even if the board was republished —
      // stale coverage beats a spinner while the fresh run catches up).
      setField(cached.fs.matched >= 2 ? { status: 'ready', fs: cached.fs } : { status: 'empty' });
      showingCache = true;
      const fresh = cached.generatedAt === snap.generatedAt && Date.now() - cached.computedAt < COOLDOWN_MS;
      if (fresh) return; // recent + unchanged → don't re-simulate
    }

    if (!showingCache) setField({ status: 'loading', phase: 'Starting…' });
    computeFieldStrength(snap, {
      // Keep the cached result on screen during a background refresh — only drive
      // the progress UI when we have nothing to show yet.
      onProgress: p => { if (!showingCache) setField({ status: 'loading', phase: p.phase }); },
      ...(isDemoSnapshot(snap) ? { demoPins: demoPins(snap) } : {}),
      players: FIELD_PLAYERS,
      prepare: async () => { await initWasm(); },
    }).then(fs => {
      setField(fs.matched >= 2 ? { status: 'ready', fs } : { status: 'empty' });
      if (fs.matched >= 2) {
        void writeField({ slug, generatedAt: snap.generatedAt, computedAt: Date.now(), fs }).catch(() => {});
      }
    });
  }
  createEffect(() => {
    const snap = published();
    if (snap && ['players', 'seeds', 'h2h'].includes(activeTab())) void startField(snap);
  });

  return (
    // lb-hide-*: when a page is hidden, every cross-tab link into it goes inert
    // (see leaderboard.css) — nothing on the board points at a page that isn't there.
    <div
      class="h-full overflow-y-auto lb-page"
      classList={{
        'lb-hide-players': hiddenTabs().has('players'),
        'lb-hide-map': hiddenTabs().has('map'),
      }}
    >
      <div class="max-w-6xl mx-auto p-4 md:p-6 space-y-5">
        <Switch>
          {/* Loading */}
          <Match when={state().status === 'loading'}>
            <div class="flex items-center justify-center py-32 gap-3 text-text-secondary">
              <div class="animate-spin w-5 h-5 border-2 border-accent-blue border-t-transparent rounded-full" />
              <span class="text-sm">Loading leaderboard…</span>
            </div>
          </Match>

          {/* Not found */}
          <Match when={state().status === 'notFound'}>
            <div class="text-center py-32 space-y-2">
              <h1 class="lb-display text-3xl font-bold text-text-primary">Not found</h1>
              <p class="text-sm text-text-muted">
                No leaderboard lives at <span class="font-mono">/{params.slug}</span> — it may be private or unpublished.
              </p>
            </div>
          </Match>

          {/* Members only: the board belongs to a Discord server (never named
              here, since you're not in it). */}
          <Match when={state().status === 'denied' && (state() as { reason: BoardDenial }).reason}>
            {reason => (
              <Show
                when={reason() === 'not_member'}
                fallback={
                  <AuthGate
                    variant="page"
                    reconnect={reason() === 'reconnect'}
                    title={reason() === 'reconnect' ? undefined : 'Sign in to see this board'}
                    description={
                      reason() === 'reconnect'
                        ? undefined
                        : "It belongs to a Discord community, and only its members can see it. Sign in with Discord so I can check you're in it."
                    }
                  />
                }
              >
                <div class="text-center py-32 space-y-2">
                  <h1 class="lb-display text-3xl font-bold text-text-primary">Members only</h1>
                  <p class="text-sm text-text-muted">
                    This board belongs to a Discord server you're not in, and only its members can see it.
                  </p>
                  <p class="text-xs text-text-muted">
                    Just joined? Give it a few minutes, then{' '}
                    <button class="text-accent-blue hover:underline" onClick={retry}>try again</button>.
                  </p>
                </div>
              </Show>
            )}
          </Match>

          {/* Error */}
          <Match when={state().status === 'error'}>
            <div class="text-center py-32 space-y-3">
              <h1 class="lb-display text-3xl font-bold text-text-primary">Something broke</h1>
              <p class="text-sm text-accent-red">{(state() as { message: string }).message}</p>
              <button class="text-xs text-text-primary bg-bg-tertiary hover:bg-bg-tertiary/70 rounded-lg px-3 py-1.5" onClick={retry}>Retry</button>
            </div>
          </Match>

          {/* Loaded */}
          <Match when={snapshot()}>
            {s => (
              <>
                {/* ── Masthead ── */}
                <div class="lb-reveal flex flex-wrap items-end justify-between gap-3">
                  <div class="flex items-center gap-3 min-w-0">
                    <img src="/favicon.svg" alt="" class="w-9 h-9 shrink-0" />
                    <div class="min-w-0">
                      <h1 class="lb-display lb-title text-3xl md:text-4xl font-extrabold leading-none truncate">{s().title}</h1>
                      <p class="lb-submast mt-1.5">
                        <span>Public dashboard</span>
                        <span class="lb-dot">·</span>
                        <Show when={s().status === 'live'} fallback={<span>Final standings</span>}>
                          <span class="lb-live" /><span>Live</span>
                        </Show>
                        <span class="lb-dot">·</span>
                        <span>updated {relativeTime(s().generatedAt)}</span>
                      </p>
                    </div>
                  </div>

                  <div class="flex flex-wrap gap-2 text-[11px] text-text-secondary">
                    <Show when={s().season != null}>
                      <span class="lb-chip">Season {s().season}</span>
                    </Show>
                    <span class="lb-chip">{s().format.label}</span>
                    <span class="lb-chip">{s().competitors.length} player{s().competitors.length === 1 ? '' : 's'}</span>
                    <span class="lb-chip lb-chip-accent">
                      {s().rounds.length === 0
                        ? 'Not started'
                        : (() => {
                            // The latest round's real number — seasons continuing a
                            // community count can be on round 326 with 3 rounds played.
                            const latest = s().rounds[s().rounds.length - 1].index;
                            return `Round ${latest}${s().status === 'live' ? '' : ` / ${latest}`}`;
                          })()}
                    </span>
                  </div>
                </div>

                {/* Live countdown to a committed Fair Draw round (real-time, clock-driven) */}
                <Show when={s().upcoming}>
                  {up => <UpcomingDrawBanner upcoming={up()} />}
                </Show>

                <Show
                  when={s().rounds.length > 0}
                  fallback={
                    <div class="text-center py-24 space-y-3 lb-reveal" style={{ '--lb-delay': '100ms' }}>
                      <div class="inline-flex items-center gap-2 text-accent-blue">
                        <span class="lb-live" />
                        <span class="text-sm font-medium">Results coming soon</span>
                      </div>
                      <p class="text-sm text-text-muted max-w-md mx-auto">
                        This board is live, but the first round hasn't been scored yet. Check back once submissions are in — the link stays the same.
                      </p>
                      <Show when={s().discordThreadUrl}>
                        {url => <DiscordJoinLink url={url()} class="max-w-sm mx-auto" />}
                      </Show>
                    </div>
                  }
                >
                  {/* ── Tabs ── */}
                  <div class="lb-tabs lb-reveal" style={{ '--lb-delay': '100ms' }}>
                    <Tabs tabs={tabs()} activeTab={activeTab()} onTabChange={setActiveTab} size="sm" />
                  </div>
                  <Show when={engineLine()}>
                    {line => <p class="lb-engine-note text-[11px] text-text-muted px-1 -mt-1 mb-3">{line()}</p>}
                  </Show>

                  <Show when={LIVE_STRIP_TABS.has(activeTab())}>
                    <LiveStrip snapshot={s()} live={live} />
                  </Show>

                  {/* 5K badges deep inside the tabs read the board's own distance. */}
                  <BoardFiveK.Provider value={() => s().fiveKMeters}>
                  <Switch>
                    <Match when={activeTab() === 'overview'}>
                      <OverviewTab snapshot={s()} onSelectTab={setActiveTab} onPlayerClick={goToPlayer} onRoundClick={goToRound} />
                    </Match>
                    <Match when={activeTab() === 'rounds'}>
                      <RoundsTab snapshot={s()} onPlayerClick={goToPlayer} onRoundClick={goToRound} />
                    </Match>
                    <Match when={activeTab() === 'table'}>
                      <TableTab snapshot={s()} onPlayerClick={goToPlayer} onRoundClick={goToRound} />
                    </Match>
                    <Match when={activeTab() === 'h2h'}>
                      <HeadToHeadTab snapshot={s()} field={field} onPlayerClick={goToPlayer} />
                    </Match>
                    <Match when={activeTab() === 'map'}>
                      <MapTab snapshot={s()} focusRound={pendingRound} expanded={mapExpanded} onExpandedChange={setMapExpanded} />
                    </Match>
                    <Match when={activeTab() === 'fivek'}>
                      <FiveKTab snapshot={s()} onPlayerClick={goToPlayer} expanded={fivekExpanded} onExpandedChange={setFivekExpanded} />
                    </Match>
                    <Match when={activeTab() === 'players'}>
                      <PlayersTab snapshot={s()} field={field} focusKey={pendingPlayer} onRoundClick={goToRound} />
                    </Match>
                    <Match when={activeTab() === 'seeds'}>
                      <SeedsTab snapshot={s()} field={field} onPlayerClick={goToPlayer} />
                    </Match>
                    <Match when={activeTab() === 'scoring'}>
                      <Suspense
                        fallback={
                          <div class="flex items-center justify-center py-16 gap-3 text-text-secondary">
                            <div class="animate-spin w-4 h-4 border-2 border-accent-blue border-t-transparent rounded-full" />
                            <span class="text-sm">Loading the scoring rules…</span>
                          </div>
                        }
                      >
                        <ScoringTab snapshot={s()} />
                      </Suspense>
                    </Match>
                    <Match when={activeTab() === 'rules'}>
                      <RulesTab snapshot={s()} />
                    </Match>
                  </Switch>
                  </BoardFiveK.Provider>
                </Show>

                {/* Footer */}
                <div class="pt-6 flex items-center justify-center gap-1.5 text-[11px] text-text-muted">
                  <span>Made with</span>
                  <img src="/favicon.svg" alt="" class="w-4 h-4 lb-heart-logo" />
                  <span>by <a class="text-accent-blue hover:underline" href="/">{installedSite().name}</a></span>
                </div>
              </>
            )}
          </Match>
        </Switch>
      </div>
    </div>
  );
}

export default Leaderboard;
