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

import { createDeferred, createEffect, createMemo, createSignal, lazy, Loading, Match, onSettled, Show, Switch } from 'solid-js';
import { useParams, useNavigate } from '@solidjs/router';
import { Tabs } from '@tpg-kit/ui';
import { AuthGate, installedSite } from '@tpg-kit/shell';
import { accessToken, ensureFreshToken } from '@tpg-kit/shell/auth';
import { usePageTitle } from '@tpg-kit/solid';
import { toYaml } from '@tpg-kit/scoring';
import { downloadFile } from '@tpg-kit/browser';
import type { LoadResult } from '@tpg-kit/client';
import { siteApi } from '@tpg-kit/shell/api';
import { useTpgUnit } from '@tpg-kit/shell/settings';
import { foldLiveRound } from '@tpg-kit/board';
import { demoSnapshot, demoLiveFeed, isDemoSnapshot, demoPins, DEMO_SLUGS } from './demo-fixtures';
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
import { UnitSwitch } from './leaderboard/UnitSwitch';
import { useLiveBoard } from './leaderboard/useLiveBoard';
import { TabBoundary } from './leaderboard/TabBoundary';
import { BOARD_SCORING } from './scoring-options';
import { engineNote } from './engine-note';
import { boardProblem } from './board-shape';
import '@tpg-kit/widgets/leaderboard.css';

/** The tabs that show the round in play, and so its one line of explanation. */
const LIVE_STRIP_TABS = new Set(['overview', 'rounds', 'table', 'map', 'players']);
/** The tabs that read the field strength: opening one starts its run. */
const FIELD_TABS = ['players', 'seeds', 'h2h'];
const NO_TABS: ReadonlySet<string> = new Set();

/** The field strength's player data: the site's player source and the roster's saved matches (read when the run asks). */
const FIELD_PLAYERS: FieldPlayers = {
  load: async () => { await initTracker(); return fetchPlayers(); },
  submissions: id => fetchSubmissions(id),
  get overrides() { return loadOverrides(); },
};

/** A dev build's demo boards, by slug: no Worker or publish behind them. */
const isDemoSlug = (slug: string) => installedSite().dev === true && DEMO_SLUGS.some(d => d.slug === slug);

function relativeTime(ms: number): string {
  const diff = Date.now() - ms;
  const min = 60_000, hr = 60 * min, day = 24 * hr;
  if (diff < min) return 'just now';
  if (diff < hr) return `${Math.round(diff / min)}m ago`;
  if (diff < day) return `${Math.round(diff / hr)}h ago`;
  return `${Math.round(diff / day)}d ago`;
}

/** A link to the board's KML is the board's own with ".kml" on its end (see Board). */
const isKmlLink = (slug: string) => slug.toLowerCase().endsWith('.kml');

/**
 * The masthead's round chip: the latest round's real number (seasons continuing a community count can be
 * on round 326 with 3 rounds played), or "Not started". Empty for a board without a list of rounds, or
 * whose latest round isn't one: its tabs say what's wrong.
 */
function roundChip(s: LeaderboardSnapshot): string {
  if (!Array.isArray(s.rounds)) return '';
  if (s.rounds.length === 0) return 'Not started';
  const latest = s.rounds[s.rounds.length - 1]?.index;
  if (latest == null) return '';
  return `Round ${latest}${s.status === 'live' ? '' : ` / ${latest}`}`;
}

export function Leaderboard() {
  const params = useParams<{ slug: string }>();
  // The board is the slug without that ending.
  const slug = createMemo(() => (isKmlLink(params.slug) ? params.slug.slice(0, -4) : params.slug));
  // One page a board: everything below is made for its slug, and another board's link followed in place
  // starts over with that board.
  return <Show when={slug()} keyed>{board => <Board slug={board} />}</Show>;
}

function Board(props: { slug: string }) {
  const params = useParams<{ slug: string; tab?: string; sub?: string }>();
  const navigate = useNavigate();
  const slug = () => props.slug;

  // The board as the Worker has it. The page waits for it under its <Loading>, and again each time
  // `retry` asks once more. Its answer says how it went (found, not there, members only, an error), so
  // nothing here throws. The live poll writes a newer copy over it when the host has published since.
  const [attempt, setAttempt] = createSignal(0);
  const [loaded, setLoaded] = createSignal<LoadResult>((): LoadResult | Promise<LoadResult> => {
    attempt();
    const board = slug();
    // Dev-only demo snapshots for design iteration (no Worker / publish needed).
    const demo = isDemoSlug(board) ? demoSnapshot(board) : null;
    return demo ? { status: 'ok', snapshot: demo } : siteApi().leaderboards.loadSnapshot(board);
  });
  const retry = () => setAttempt(n => n + 1);
  /** Why the Worker refused the board, when it did. */
  const denial = () => { const s = loaded(); return s.status === 'denied' ? s.reason : null; };
  const failure = () => { const s = loaded(); return s.status === 'error' ? s.message : ''; };

  // What the host published, exactly as they published it.
  const published = createMemo<LeaderboardSnapshot | null>(() => {
    const s = loaded();
    return s.status === 'ok' ? s.snapshot : null;
  });

  // The round in play: only ever a list of posts, scored here in the browser.
  const live = useLiveBoard({
    published,
    slug,
    readFeed: async board => (installedSite().dev === true ? demoLiveFeed(board) : null) ?? siteApi().leaderboards.loadLiveFeed(board),
    readVersion: async board => (isDemoSlug(board) ? null : siteApi().leaderboards.loadBoardVersion(board)),
    // A republished board replaces the one on screen only if it can be shown (board-shape.ts). One that
    // can't is said once on the console, and the board on screen stays: the look has moved on to that
    // version already, so it isn't asked for again, as for one that can't be read at all.
    onBoardChanged: async board => {
      const next = await siteApi().leaderboards.loadSnapshot(board);
      if (next.status !== 'ok') return;
      const problem = boardProblem(next.snapshot);
      if (problem) {
        console.warn(`[boards] the board was published again, but I can't show it (${problem}), so the one on screen stays.`);
        return;
      }
      setLoaded(next);
    },
  });

  // What the published board lacks that the page or a tab reads, if anything (board-shape.ts). Only a
  // board's first load can put such a board on screen: the page's lines over the whole board (the round
  // in play, the engine's note, the live strip) step aside for it, and each tab says what it can't read.
  const problem = createMemo(() => {
    const board = published();
    return board ? boardProblem(board) : null;
  });

  // What's on screen: the published board with the round in play folded in.
  const snapshot = createMemo<LeaderboardSnapshot | null>(() => {
    const board = published();
    if (!board) return null;
    return problem() ? board : foldLiveRound(board, live.feed(), BOARD_SCORING);
  });

  // The board's pages, from the shared registry, minus anything the host hid at
  // publish time. The Rules tab additionally needs published rules (markdown or
  // a doc link), and Scoring needs the published scoring rules (boards from
  // before that page existed don't carry them). The 5K tracker shows a "no 5Ks yet" state on boards without a
  // sub-100 m hit so it stays discoverable — unless the host hid it.
  const hiddenTabs = createMemo(() => {
    const hidden = snapshot()?.hiddenTabs;
    return new Set(Array.isArray(hidden) ? hidden : []);
  });
  const tabs = createMemo(() =>
    BOARD_TABS.filter(t => !hiddenTabs().has(t.id)
      && (t.id !== 'rules' || !!snapshot()?.rules)
      && (t.id !== 'scoring' || !!snapshot()?.scoring))
  );

  // D48: on a board another engine scored, scores whose replay differs show no breakdown;
  // one line under the tab bar, on every tab, says why (engine-note.ts).
  const engineLine = createMemo(() => {
    const board = snapshot();
    return board && !problem() ? engineNote(board) : null;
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
    navigate(id === 'overview' ? `/leaderboard/${slug()}` : `/leaderboard/${slug()}/${id}`);
  }

  // The expanded map is its own URL (/map/full) — linkable, and Esc/close is a
  // history step back to the normal map rather than lost UI state.
  const mapExpanded = createMemo(() => activeTab() === 'map' && params.sub === 'full');
  function setMapExpanded(full: boolean) {
    navigate(`/leaderboard/${slug()}/map${full ? '/full' : ''}`);
  }

  // The 5K map gets the same linkable focus mode (/fivek/full).
  const fivekExpanded = createMemo(() => activeTab() === 'fivek' && params.sub === 'full');
  function setFivekExpanded(full: boolean) {
    navigate(`/leaderboard/${slug()}/fivek${full ? '/full' : ''}`);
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

  // The page waits for the board under its <Loading>. What stands outside that boundary reads these
  // instead, which wait for nothing: the tab's title and the frame's classes are the bare ones until the
  // board is in, and the last answer is the one yaml() and the look again on sign-in go by.
  const settled = createDeferred<LoadResult | null>(() => loaded(), { loadingValue: null });
  // Same title the link preview writes (functions/leaderboard/[[path]].ts), so
  // the browser tab and the card someone pasted in Discord agree.
  const title = createDeferred(
    () => {
      const name = snapshot()?.title;
      return name ? boardPageTitle(name, activeTab()) : 'Leaderboard';
    },
    { loadingValue: 'Leaderboard' },
  );
  usePageTitle(title, installedSite().name);
  const hides = createDeferred(() => hiddenTabs(), { loadingValue: NO_TABS });

  // The combined-rounds KML lives on the API host at /leaderboards/{slug}.kml,
  // but a user will naturally append ".kml" to this board's URL. Rather than try
  // to render "{slug}.kml" as a board (which fetches XML and blows up on JSON
  // parse), fetch the KML (signed in: a board published to a server only
  // answers its members), hand it over as a download, and show the board, which
  // is asked for by its own slug meanwhile.
  onSettled(() => {
    if (!isKmlLink(params.slug)) return;
    const board = slug();
    void (async () => {
      try {
        const kml = await siteApi().leaderboards.getKml(board, await ensureFreshToken());
        if (kml) downloadFile(kml, `${board}.kml`, 'application/vnd.google-earth.kml+xml');
      } catch {
        // The board's own load says why (not found, members only, …).
      }
      navigate(`/leaderboard/${board}`, { replace: true });
    })();
  });

  // A members-only board refused you: signing in (or reconnecting) in place
  // changes the token, so look again with it.
  createEffect(
    () => ({ token: accessToken(), denied: settled()?.status === 'denied' }),
    (now, before) => {
      if (before && now.token !== before.token && now.denied) retry();
    },
  );

  // Hidden recovery hatch: expose `yaml()` in the console (no UI) so the baked
  // snapshot this page is rendering can be pulled back out as a file — a backup
  // for a host who only still has the published board. The snapshot has every
  // round (targets + results + standings + stats), though not the raw host
  // context (no submissions bodies / generation settings). Scoped to this route:
  // attached on mount, removed on cleanup.
  function downloadYaml(): string {
    const last = settled();
    const snap = last?.status === 'ok' ? last.snapshot : null;
    if (!snap) { console.warn('[tpg] No leaderboard loaded yet — try again once it has rendered.'); return 'not ready'; }
    const name = (snap.title || slug()).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'leaderboard';
    downloadFile('# TPG public leaderboard snapshot\n' + toYaml(snap) + '\n', `tpg-board-${name}.yaml`, 'text/yaml');
    return `Downloading tpg-board-${name}.yaml`;
  }
  onSettled(() => {
    (window as unknown as { yaml: () => string }).yaml = downloadYaml;
    console.info('[tpg] Tip: run yaml() to download this board as a YAML file.');
    return () => {
      if ((window as unknown as { yaml?: () => string }).yaml === downloadYaml) {
        delete (window as unknown as { yaml?: () => string }).yaml;
      }
    };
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
  async function startField(snap: LeaderboardSnapshot, board: string) {
    if (fieldStarted) return;
    fieldStarted = true;

    let showingCache = false;
    const cached = await readField(board).catch(() => null);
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
        void writeField({ slug: board, generatedAt: snap.generatedAt, computedAt: Date.now(), fs }).catch(() => {});
      }
    });
  }
  // The run starts outside Solid, with the board and its slug in hand.
  createEffect(
    () => {
      const snap = published();
      return snap && FIELD_TABS.includes(activeTab()) ? { snap, board: slug() } : null;
    },
    run => {
      if (run) void startField(run.snap, run.board);
    },
  );

  return (
    // lb-hide-*: when a page is hidden, every cross-tab link into it goes inert
    // (see leaderboard.css) — nothing on the board points at a page that isn't there.
    <div
      class={[
        'h-full overflow-y-auto lb-page',
        {
          'lb-hide-players': hides().has('players'),
          'lb-hide-map': hides().has('map'),
        },
      ]}
    >
      <div class="max-w-6xl mx-auto p-4 md:p-6 space-y-5">
        {/* Loading: until the board's first answer, and again while Retry (or a sign-in) asks once more. */}
        <Loading
          on={attempt()}
          fallback={
            <div class="flex items-center justify-center py-32 gap-3 text-text-secondary">
              <div class="animate-spin w-5 h-5 border-2 border-accent-blue border-t-transparent rounded-full" />
              <span class="text-sm">Loading leaderboard…</span>
            </div>
          }
        >
        <Switch>
          {/* Not found */}
          <Match when={loaded().status === 'notFound'}>
            <div class="text-center py-32 space-y-2">
              <h1 class="lb-display text-3xl font-bold text-text-primary">Not found</h1>
              <p class="text-sm text-text-muted">
                No leaderboard lives at <span class="font-mono">/{slug()}</span> — it may be private or unpublished.
              </p>
            </div>
          </Match>

          {/* Members only: the board belongs to a Discord server (never named
              here, since you're not in it). */}
          <Match when={denial()}>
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
          <Match when={loaded().status === 'error'}>
            <div class="text-center py-32 space-y-3">
              <h1 class="lb-display text-3xl font-bold text-text-primary">Something broke</h1>
              <p class="text-sm text-accent-red">{failure()}</p>
              <button class="text-xs text-text-primary bg-bg-tertiary hover:bg-bg-tertiary/70 rounded-lg px-3 py-1.5" onClick={retry}>Retry</button>
            </div>
          </Match>

          {/* Loaded */}
          <Match when={snapshot()}>
            {s => {
              useTpgUnit(() => s().distanceUnit);
              return (
              <>
                {/* ── Masthead ── */}
                <div class="lb-reveal flex flex-wrap items-end justify-between gap-3">
                  <div class="flex items-center gap-3 min-w-0">
                    <img src="/favicon.svg" alt="" class="w-9 h-9 shrink-0" />
                    <div class="min-w-0">
                      <h1 class="lb-display lb-title text-3xl md:text-4xl font-extrabold leading-9 md:leading-10 truncate">{s().title}</h1>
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
                    {/* A board that lacks one of these (board-shape.ts) leaves its chip out. */}
                    <span class={['lb-chip', { hidden: !s().format?.label }]}>{s().format?.label}</span>
                    <span class={['lb-chip', { hidden: !Array.isArray(s().competitors) }]}>
                      {s().competitors?.length ?? 0} player{s().competitors?.length === 1 ? '' : 's'}
                    </span>
                    <span class={['lb-chip lb-chip-accent', { hidden: !roundChip(s()) }]}>{roundChip(s())}</span>
                    <UnitSwitch tpgUnit={s().distanceUnit} />
                  </div>
                </div>

                {/* Live countdown to a committed Fair Draw round (real-time, clock-driven) */}
                <Show when={s().upcoming}>
                  {up => <UpcomingDrawBanner upcoming={up()} />}
                </Show>

                {/* "Results coming soon" for a board with no round yet. One without a list of rounds shows
                    its tabs, which say they can't read it. */}
                <Show
                  when={!Array.isArray(s().rounds) || s().rounds.length > 0}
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

                  <Show when={LIVE_STRIP_TABS.has(activeTab()) && !problem()}>
                    <LiveStrip snapshot={s()} live={live} />
                  </Show>

                  {/* 5K badges deep inside the tabs read the board's own distance. Each tab's panel has a
                      boundary of its own: a tab that can't read the board breaks alone (TabBoundary.tsx). */}
                  <BoardFiveK value={() => s().fiveKMeters}>
                  <Switch>
                    <Match when={activeTab() === 'overview'}>
                      <TabBoundary tab="overview">
                        <OverviewTab snapshot={s()} onSelectTab={setActiveTab} onPlayerClick={goToPlayer} onRoundClick={goToRound} />
                      </TabBoundary>
                    </Match>
                    <Match when={activeTab() === 'rounds'}>
                      <TabBoundary tab="rounds">
                        <RoundsTab snapshot={s()} onPlayerClick={goToPlayer} onRoundClick={goToRound} />
                      </TabBoundary>
                    </Match>
                    <Match when={activeTab() === 'table'}>
                      <TabBoundary tab="table">
                        <TableTab snapshot={s()} onPlayerClick={goToPlayer} onRoundClick={goToRound} />
                      </TabBoundary>
                    </Match>
                    <Match when={activeTab() === 'h2h'}>
                      <TabBoundary tab="head to head">
                        <HeadToHeadTab snapshot={s()} field={field} onPlayerClick={goToPlayer} />
                      </TabBoundary>
                    </Match>
                    <Match when={activeTab() === 'map'}>
                      <TabBoundary tab="map">
                        <MapTab snapshot={s()} focusRound={pendingRound} expanded={mapExpanded} onExpandedChange={setMapExpanded} />
                      </TabBoundary>
                    </Match>
                    <Match when={activeTab() === 'fivek'}>
                      <TabBoundary tab="5K">
                        <FiveKTab snapshot={s()} onPlayerClick={goToPlayer} expanded={fivekExpanded} onExpandedChange={setFivekExpanded} />
                      </TabBoundary>
                    </Match>
                    <Match when={activeTab() === 'players'}>
                      <TabBoundary tab="players">
                        <PlayersTab snapshot={s()} field={field} focusKey={pendingPlayer} onRoundClick={goToRound} />
                      </TabBoundary>
                    </Match>
                    <Match when={activeTab() === 'seeds'}>
                      <TabBoundary tab="seeds">
                        <SeedsTab snapshot={s()} field={field} onPlayerClick={goToPlayer} />
                      </TabBoundary>
                    </Match>
                    <Match when={activeTab() === 'scoring'}>
                      <TabBoundary tab="scoring">
                        <Loading
                          fallback={
                            <div class="flex items-center justify-center py-16 gap-3 text-text-secondary">
                              <div class="animate-spin w-4 h-4 border-2 border-accent-blue border-t-transparent rounded-full" />
                              <span class="text-sm">Loading the scoring rules…</span>
                            </div>
                          }
                        >
                          <ScoringTab snapshot={s()} />
                        </Loading>
                      </TabBoundary>
                    </Match>
                    <Match when={activeTab() === 'rules'}>
                      <TabBoundary tab="rules">
                        <RulesTab snapshot={s()} />
                      </TabBoundary>
                    </Match>
                  </Switch>
                  </BoardFiveK>
                </Show>

                {/* Footer */}
                <div class="pt-6 flex items-center justify-center gap-1.5 text-[11px] text-text-muted">
                  <span>Made with</span>
                  <img src="/favicon.svg" alt="" class="w-4 h-4 lb-heart-logo" />
                  <span>by <a class="text-accent-blue hover:underline" href="/">{installedSite().name}</a></span>
                </div>
              </>
              );
            }}
          </Match>
        </Switch>
        </Loading>
      </div>
    </div>
  );
}

export default Leaderboard;
