// TPG Tournament — the analysis room for a single-elimination bracket.
//
// The source of truth is the official Challonge bracket; the numbers come from
// the same coverage model the World Cup page uses (every player's real tracker
// pins, scored against a uniform-on-land pool of possible targets). What's
// different here is that a knockout bracket doesn't need simulating: it solves
// exactly, in a couple of milliseconds, which is what makes the leverage and
// rooting-interest views possible at all.

import { createEffect, createMemo, createSignal, Match, onSettled, Show, Switch } from 'solid-js';
import { useSearchParams } from '@solidjs/router';
import type { Coordinate, Point } from '@tpg-kit/geo';
import type { User } from '@tpg-kit/import';
import { Tabs } from '@tpg-kit/ui';
import { usePageTitle } from '@tpg-kit/solid';
import { installedSite } from '@tpg-kit/shell';
import { siteApi } from '@tpg-kit/shell/api';
import { initWasm } from '@tpg-kit/geo-wasm';
import { fetchPlayers, fetchSubmissions } from '@tpg-kit/shell/sources';
import { getTargetPool } from '@tpg-kit/bracket';
import { loadOverrides, saveOverride } from '@tpg-kit/browser/players';
import { matchPlayers, buildDistanceRows } from '@tpg-kit/worldcup';
import {
  DEFAULT_SLUG,
  TOURNAMENTS,
  buildBracket,
  challongeUrl,
  computeLeverage,
  forecastBracket,
  knownEntrants,
  playedMatches,
  playerForm,
  splitDraws,
  type Bracket,
  type DrawLuck,
  type MeGuess,
  type RosterMatch,
  type TournamentData,
} from '@tpg-kit/bracket';
import { findMe, saveMe } from './bracket-me';
import { luckInWorker, pairwiseInWorker } from './bracket-client';
import { initTracker, trackerReady } from '@tpg-kit/shell/tracker';
import { playerSource } from '@tpg-kit/shell/settings';
import { currentUser, isAuthenticated } from '@tpg-kit/shell/auth';
import { allNamesFor, aliasMapReady, ensureAliasMap, myAliases, resolveHandle } from '@tpg-kit/shell/aliases';
import { ImportGate } from './pieces';
import './tournament/tournament.css';
import { SetupPanel } from './tournament/SetupPanel';
import { OverviewTab } from './tournament/OverviewTab';
import { PlayersTab } from './tournament/PlayersTab';
import { ProfileTab } from './tournament/ProfileTab';
import { BracketTab } from './tournament/BracketTab';
import { MatchesTab } from './tournament/MatchesTab';
import { HeadToHeadTab } from './tournament/HeadToHeadTab';

type Stage = 'idle' | 'data' | 'players' | 'matrix' | 'pairwise' | 'luck' | 'ready' | 'error';

const POOL_KEY = 'tpg_tt_poolsize';
const REDRAW_KEY = 'tpg_tt_redraws';
const SLUG_KEY = 'tpg_tt_slug';

function loadIntSetting(key: string, fallback: number): number {
  try {
    const v = parseInt(localStorage.getItem(key) ?? '', 10);
    if (Number.isFinite(v) && v > 0) return v;
  } catch {}
  return fallback;
}

/**
 * The bracket, live off Challonge through the site's passthrough, or the Worker's snapshot when
 * that can't be reached (the snapshots are real tournaments, so they're in R2, not the code): the
 * site's siteApi().tournaments.load.
 */
function loadTournament(slug: string): Promise<TournamentData> {
  return siteApi().tournaments.load(slug);
}

export function Tournament() {
  const [searchParams, setSearchParams] = useSearchParams();

  /** The season the page opens on: the link's, else the one last looked at, else the latest. */
  const initialSlug = () => {
    const fromUrl = typeof searchParams.t === 'string' ? searchParams.t : undefined;
    if (fromUrl && TOURNAMENTS.some((t) => t.slug === fromUrl)) return fromUrl;
    try {
      const stored = localStorage.getItem(SLUG_KEY);
      if (stored && TOURNAMENTS.some((t) => t.slug === stored)) return stored;
    } catch {}
    return DEFAULT_SLUG;
  };

  // The season is worked out once, as the page opens, and keeps what it has from then on: the page's
  // season leads and the URL follows it (the effect further down), never the other way round.
  const [slug, setSlugRaw] = createSignal<string>((was: string | undefined) => was ?? initialSlug());
  const tournamentRef = createMemo(() => TOURNAMENTS.find((t) => t.slug === slug()));
  usePageTitle(() => tournamentRef()?.name ?? 'TPG Tournament', installedSite().name);

  const [data, setData] = createSignal<TournamentData | null>(null);
  const [users, setUsers] = createSignal<User[]>([]);
  const [roster, setRoster] = createSignal<Map<string, RosterMatch>>(new Map());
  const [rowsBySource, setRowsBySource] = createSignal<Map<string, Float64Array>>(new Map());
  const [seeds, setSeeds] = createSignal<Coordinate[]>([]);
  const [strength, setStrength] = createSignal<Float64Array | null>(null);
  const [winProb, setWinProb] = createSignal<Float64Array | null>(null);
  const [drawLuck, setDrawLuck] = createSignal<DrawLuck[] | null>(null);

  const [stage, setStage] = createSignal<Stage>('idle');
  const [stageDetail, setStageDetail] = createSignal('');
  const [stageProgress, setStageProgress] = createSignal<number | null>(null);
  const [error, setError] = createSignal<string | null>(null);

  const [poolSize, setPoolSizeRaw] = createSignal(loadIntSetting(POOL_KEY, 5000));
  const [redraws, setRedrawsRaw] = createSignal(loadIntSetting(REDRAW_KEY, 2000));

  const [activeTab, setActiveTab] = createSignal('overview');
  /** Player shown in the explorer / highlighted in the bracket. */
  const [focusPlayer, setFocusPlayer] = createSignal<number | null>(null);
  const [focusMatch, setFocusMatch] = createSignal<number | null>(null);
  const [h2hA, setH2hA] = createSignal<number | null>(null);
  const [h2hB, setH2hB] = createSignal<number | null>(null);

  const busy = createMemo(() => {
    const s = stage();
    return s !== 'ready' && s !== 'error' && s !== 'idle';
  });

  // ── Derived, in order ──────────────────────────────────────────────────

  const bracket = createMemo<Bracket | null>(() => {
    const d = data();
    if (!d) return null;
    try {
      return buildBracket(d);
    } catch (e) {
      console.error('[Tournament] Bracket build failed:', e);
      return null;
    }
  });

  /** Distance rows in participant order — what every number downstream reads. */
  const rowsOf = (b: Bracket | null, matches: Map<string, RosterMatch>, cache: Map<string, Float64Array>): (Float64Array | null)[] =>
    b
      ? b.participants.map((p) => {
          const m = matches.get(p.name);
          return m?.sourceId ? (cache.get(m.sourceId) ?? null) : null;
        })
      : [];
  const rows = createMemo<(Float64Array | null)[]>(() => rowsOf(bracket(), roster(), rowsBySource()));

  const forecast = createMemo(() => {
    const b = bracket();
    const w = winProb();
    if (!b || !w || w.length !== b.participants.length ** 2) return null;
    return forecastBracket(b, w);
  });

  /**
   * The same solve with results ignored — the bracket as it was drawn. Anything
   * asking a question *about the draw* (is it balanced? was it kind to you?)
   * has to read this one, or it just re-measures who happened to win.
   */
  const forecastBlind = createMemo(() => {
    const b = bracket();
    const w = winProb();
    if (!b || !w || w.length !== b.participants.length ** 2) return null;
    return forecastBracket(b, w, { pinResults: false });
  });

  /**
   * The community alias map, in the shape the matchers want. Both the roster
   * matcher and "who am I" resolve names to a Discord account through this —
   * comparing display names alone can't link "Vorn" to "Брык".
   */
  const aliases = {
    namesFor: (name: string) => allNamesFor(name),
    handleFor: (name: string) => resolveHandle(name),
  };

  /**
   * Which entrant the signed-in user is. The Discord *username* leads, because
   * that's the alias map's canonical key; their registered in-game names come
   * next, and the display name is only a fallback. `mePick` overrides it all.
   */
  const [meVersion, setMeVersion] = createSignal(0);
  const me = createMemo<MeGuess | null>(() => {
    meVersion(); // re-resolve after a manual pick
    const b = bracket();
    const user = currentUser();
    if (!b || !isAuthenticated() || !user) return null;
    aliasMapReady(); // re-resolve once the map lands
    return findMe(slug(), b.participants, [user.username, ...myAliases(), user.global_name], aliases);
  });

  function mePick(participantName: string | null) {
    saveMe(slug(), participantName);
    setMeVersion((v) => v + 1);
  }

  /** Who the model can actually see. Everyone else auto-loses, so any number
      about them says more about the tracker than about the player. */
  const hasData = createMemo(() => {
    const b = bracket();
    if (!b) return [];
    const matches = roster();
    return b.participants.map((p) => !!matches.get(p.name)?.sourceId);
  });

  const leverage = createMemo(() => {
    const b = bracket();
    const w = winProb();
    if (!b || !w || w.length !== b.participants.length ** 2) return [];
    return computeLeverage(b, w);
  });

  const played = createMemo(() => {
    const b = bracket();
    const w = winProb();
    if (!b || !w || w.length !== b.participants.length ** 2) return [];
    return playedMatches(b, w);
  });

  const form = createMemo(() => {
    const b = bracket();
    if (!b) return new Map();
    return playerForm(b, played());
  });

  /** Played matches where the model could see both players — the only ones its
      verdict means anything about. */
  const rated = createMemo(() => {
    const seen = hasData();
    return played().filter((p) => seen[p.winnerIndex] && seen[p.loserIndex]);
  });

  // ── Pipeline ───────────────────────────────────────────────────────────

  let runToken: { cancelled: boolean } = { cancelled: false };

  /**
   * `season`: the season just switched to, for the run that starts in the same handler. A write shows
   * at Solid's next flush, so that run would still read the season before, and its bracket.
   */
  async function run(options: { refetchData?: boolean; season?: string } = {}) {
    runToken.cancelled = true;
    const token = { cancelled: false };
    runToken = token;
    setError(null);

    try {
      // 1. The bracket itself.
      const season = options.season ?? slug();
      let d = options.season === undefined ? data() : null;
      if (!d || d.slug !== season || options.refetchData) {
        setStage('data');
        setStageDetail('Reading the bracket off Challonge…');
        setStageProgress(null);
        d = await loadTournament(season);
        if (token.cancelled) return;
        setData(d);
        setDrawLuck(null);
      }

      // 2. Match the roster to tracker coverage.
      setStage('players');
      setStageDetail('Matching players to tracker data…');
      await initWasm();
      let u = users();
      if (u.length === 0) {
        u = await fetchPlayers();
        if (token.cancelled) return;
        setUsers(u);
      }
      // The alias map is what lets a Challonge name find a tracker player it
      // shares no letters with — "Vorn" is tracked as "Брык". No-op when signed
      // out or already cached. The Discord handle is worth trying too: some
      // trackers are named after the account rather than an in-game alias.
      await ensureAliasMap();
      const matched = matchPlayers(
        d.participants.map((p) => p.name),
        u,
        loadOverrides(),
        aliases,
      );
      if (token.cancelled) return;
      setRoster(new Map([...matched].map(([name, m]) => [name, { ...m, name }])));

      // 3. Possible targets.
      setStageDetail(`Sampling ${poolSize().toLocaleString('en-US')} possible targets…`);
      const seedArr = await getTargetPool(poolSize());
      if (token.cancelled) return;
      setSeeds(seedArr);

      // 4. Distance matrix — only for coverage we haven't measured yet.
      let cached = rowsBySource();
      const need = new Map<string, Point[]>();
      for (const m of matched.values()) {
        if (!m.sourceId || cached.has(m.sourceId) || need.has(m.sourceId)) continue;
        const points = await fetchSubmissions(m.sourceId);
        if (token.cancelled) return;
        if (points.length > 0) need.set(m.sourceId, points);
      }
      if (need.size > 0) {
        setStage('matrix');
        const fresh = await buildDistanceRows(
          need,
          seedArr,
          (p) => {
            setStageDetail(`Measuring coverage — ${p.playerName} (${Math.min(p.done + 1, p.total)}/${p.total})`);
            setStageProgress(p.total > 0 ? p.done / p.total : null);
          },
          token,
        );
        if (token.cancelled) return;
        // The rows as they are now, with the fresh ones: kept in hand for the matchups below, which run
        // before the signal shows this write.
        cached = new Map(rowsBySource());
        for (const [k, v] of fresh) cached.set(k, v);
        setRowsBySource(cached);
      }

      // 5. Everyone against everyone, over the whole pool.
      setStage('pairwise');
      setStageDetail('Playing every possible matchup…');
      setStageProgress(null);
      const pairwise = await pairwiseInWorker(rowsOf(bracket(), roster(), cached), seedArr.length);
      if (token.cancelled || !pairwise) return;
      const w = splitDraws(pairwise.win, pairwise.draw);
      setStrength(pairwise.strength);
      setWinProb(w);

      // 6. Draw luck: what the bracket would have looked like drawn at random.
      setStage('luck');
      setStageDetail('Re-drawing the bracket…');
      setStageProgress(0);
      const luck = await luckInWorker(d, w, redraws(), (done, total) => {
        setStageDetail(`Re-drawing the bracket… ${done.toLocaleString('en-US')}/${total.toLocaleString('en-US')}`);
        setStageProgress(done / total);
      });
      if (token.cancelled || !luck) return;
      setDrawLuck(luck);

      setStage('ready');
      setStageProgress(null);
    } catch (e) {
      if (token.cancelled) return;
      console.error('[Tournament] Analysis failed:', e);
      setError(e instanceof Error ? e.message : String(e));
      setStage('error');
    }
  }

  // Gate: with the tracker source active and nothing imported, every number on
  // the page would be a shrug — ask for the one-time import instead.
  const [trackerChecked, setTrackerChecked] = createSignal(false);
  const needsTrackers = createMemo(() => trackerChecked() && playerSource() === 'tracker' && !trackerReady());

  onSettled(() => {
    void (async () => {
      await initTracker();
      setTrackerChecked(true);
      if (!(playerSource() === 'tracker' && !trackerReady())) {
        run();
      }
    })();
  });

  function setSlug(next: string) {
    if (next === slug()) return;
    setSlugRaw(next);
    try {
      localStorage.setItem(SLUG_KEY, next);
    } catch {}
    setSearchParams({ t: next }, { replace: true });
    setData(null);
    setWinProb(null);
    setStrength(null);
    setDrawLuck(null);
    setFocusPlayer(null);
    setFocusMatch(null);
    setH2hA(null);
    setH2hB(null);
    run({ season: next });
  }

  function setPoolSize(n: number) {
    setPoolSizeRaw(n);
    try {
      localStorage.setItem(POOL_KEY, String(n));
    } catch {}
    // Rows are measured against a specific pool; a new size invalidates them.
    setRowsBySource(new Map());
    run();
  }

  function setRedraws(n: number) {
    setRedrawsRaw(n);
    try {
      localStorage.setItem(REDRAW_KEY, String(n));
    } catch {}
    run();
  }

  /**
   * Why a name came up empty. "No data" has three quite different causes and
   * only one of them is the user's to fix, so say which.
   */
  function explainUnmatched(name: string): string {
    if (!aliasMapReady()) {
      return 'the alias map needs you signed in — without it I can only match names that look alike';
    }
    const handle = resolveHandle(name);
    const others = allNamesFor(name).filter((n) => n.toLowerCase() !== name.toLowerCase());
    if (!handle && others.length === 0) {
      return 'the alias map has never seen this name — nothing links it to a tracker';
    }
    const known = [handle, ...others].filter(Boolean).join(', ');
    return `the alias map knows them as ${known}, but no tracker matches — pick one below`;
  }

  function handleOverride(name: string, sourceId: string | null | undefined) {
    saveOverride(name, sourceId);
    run();
  }

  // Keep the URL honest so a link carries the season you're looking at.
  createEffect(
    () => (searchParams.t !== slug() ? slug() : null),
    (season) => {
      if (season !== null) setSearchParams({ t: season }, { replace: true });
    },
  );

  const syncedAt = createMemo(() => {
    const d = data();
    if (!d) return null;
    return new Date(d.fetchedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  });

  const status = createMemo(() => {
    const d = data();
    if (!d) return null;
    if (d.progress >= 100) return { label: 'Complete', live: false };
    if (d.progress > 0) return { label: `${d.progress}% played`, live: true };
    return { label: 'Not started', live: false };
  });

  const tabs = [
    { id: 'overview', label: 'Overview' },
    { id: 'profile', label: 'Profile' },
    { id: 'players', label: 'Players' },
    { id: 'bracket', label: 'Bracket' },
    { id: 'matches', label: 'Matches' },
    { id: 'h2h', label: 'Matchup' },
  ];

  /**
   * The two people a match is actually about: the players when they're known,
   * otherwise whoever is most likely to fill each slot. Lets you open any box
   * in the bracket and get a real matchup rather than an empty page.
   */
  function matchSides(matchId: number): [number, number] | null {
    const b = bracket();
    const f = forecast();
    const match = b?.matchById.get(matchId);
    if (!b || !f || !match) return null;
    const known = knownEntrants(b, match);
    const sides = f.arrive.get(matchId);
    const pick = (side: 0 | 1): number | null => {
      const id = known[side];
      if (id !== null) return b.indexById.get(id) ?? null;
      const vec = sides?.[side];
      if (!vec) return null;
      let best = -1;
      for (let i = 0; i < vec.length; i++) if (best < 0 || vec[i] > vec[best]) best = i;
      return best >= 0 && vec[best] > 0 ? best : null;
    };
    const a = pick(0);
    const z = pick(1);
    return a !== null && z !== null ? [a, z] : null;
  }

  const nav = {
    toPlayer: (index: number) => {
      setFocusPlayer(index);
      setActiveTab('profile');
    },
    // Opening a match means opening the matchup — the head-to-head for the two
    // players in it, not a row in a list.
    toMatch: (matchId: number) => {
      const sides = matchSides(matchId);
      if (sides) {
        setH2hA(sides[0]);
        setH2hB(sides[1]);
      }
      setFocusMatch(matchId);
      setActiveTab('h2h');
    },
    toMatchup: (a: number, b: number) => {
      setFocusMatch(null);
      setH2hA(a);
      setH2hB(b);
      setActiveTab('h2h');
    },
    toBracket: (index: number) => {
      setFocusPlayer(index);
      setActiveTab('bracket');
    },
    toMatchList: (matchId: number) => {
      setFocusMatch(matchId);
      setActiveTab('matches');
    },
  };

  const viewProps = {
    data,
    bracket,
    forecast,
    forecastBlind,
    strength,
    winProb,
    rows,
    seeds,
    roster,
    hasData,
    me,
    mePick,
    leverage,
    drawLuck,
    played,
    rated,
    form,
    nav,
  };

  return (
    <div class="h-full overflow-y-auto tt-page">
      <div class="max-w-7xl mx-auto p-4 space-y-4">
        {/* Masthead */}
        <div class="wc-reveal">
          <div class="flex flex-wrap items-end justify-between gap-3">
            <div class="flex items-center gap-3 min-w-0">
              <svg class="w-9 h-9 shrink-0 text-accent-blue" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="1.5" d="M3 5h5v6h4M3 13h5v6h4m0-14v14m0-7h4m0-4h5m-5 8h5" />
              </svg>
              <div class="min-w-0">
                <h1 class="tt-display tt-edge-text text-3xl md:text-4xl font-extrabold uppercase tracking-wide leading-none">
                  {tournamentRef()?.name ?? 'TPG Tournament'}
                </h1>
                <p class="text-[10px] text-text-muted mt-1.5 tracking-[0.3em] uppercase flex items-center gap-2 flex-wrap">
                  <Show when={status()?.live}>
                    <span class="wc-live" />
                  </Show>
                  <span>
                    Single elimination ·{' '}
                    <a href={challongeUrl(slug())} target="_blank" rel="noopener" class="text-accent-blue hover:underline normal-case tracking-normal">
                      official bracket
                    </a>
                    <Show when={syncedAt() && !data()?.fromSnapshot}> · synced {syncedAt()}</Show>
                    <Show when={data()?.fromSnapshot}> · offline copy</Show>
                  </span>
                </p>
              </div>
            </div>

            <div class="flex flex-wrap items-center gap-2 text-[11px] text-text-secondary">
              {/* Season switcher */}
              <div class="flex rounded-full border border-white/10 overflow-hidden">
                {TOURNAMENTS.map((t) => (
                  <button
                    class={`px-3 py-1 transition-colors ${
                      t.slug === slug() ? 'bg-accent-blue/25 text-text-primary' : 'text-text-muted hover:text-text-secondary hover:bg-white/5'
                    }`}
                    title={t.name}
                    onClick={() => setSlug(t.slug)}
                  >
                    {t.short}
                  </button>
                ))}
              </div>
              <Show when={bracket()}>
                {(b) => (
                  <span class="wc-chip">
                    {b().participants.length} players · {b().rounds.length} rounds
                  </span>
                )}
              </Show>
              <Show when={status()}>
                {(s) => (
                  <span class="wc-chip">
                    {s().label}
                    <Show when={played().length > 0}>
                      {' '}
                      · {played().length} match{played().length === 1 ? '' : 'es'} in
                    </Show>
                  </span>
                )}
              </Show>
              <span class="wc-chip">CG community</span>
            </div>
          </div>
          <div class="wc-rule mt-3" />
        </div>

        <Show when={needsTrackers()}>
          <ImportGate
            title="The bracket needs fuel ⛽"
            blurb="Every match on this page is scored from each player's real tracker coverage — thousands of photo spots each. No trackers imported means there's nothing to weigh them with."
            onImported={() => run()}
          />
        </Show>

        <Show when={!needsTrackers()}>
          {/* Pipeline status */}
          <Show when={busy()}>
            <div class="bg-bg-secondary border border-white/10 rounded-xl px-4 py-3">
              <div class="flex items-center gap-3">
                <div class="animate-spin w-4 h-4 border-2 border-accent-blue border-t-transparent rounded-full shrink-0" />
                <span class="text-xs text-text-secondary flex-1">{stageDetail()}</span>
              </div>
              <Show when={stageProgress() !== null}>
                <div class="h-1 mt-2 rounded-full bg-bg-tertiary overflow-hidden">
                  <div class="h-full bg-accent-blue rounded-full transition-all duration-150" style={{ width: `${(stageProgress() ?? 0) * 100}%` }} />
                </div>
              </Show>
            </div>
          </Show>

          <Show when={stage() === 'error'}>
            <div class="bg-accent-red/10 border border-accent-red/30 rounded-xl px-4 py-3 flex items-center justify-between gap-3">
              <p class="text-xs text-accent-red">Something broke on the way here: {error()}</p>
              <button
                class="text-xs text-text-primary bg-bg-tertiary hover:bg-bg-tertiary/70 rounded-lg px-3 py-1.5 shrink-0"
                onClick={() => run({ refetchData: true })}
              >
                Retry
              </button>
            </div>
          </Show>

          <Show when={data()?.fromSnapshot && stage() === 'ready'}>
            <div class="bg-accent-yellow/10 border border-accent-yellow/25 rounded-xl px-4 py-2.5 flex items-center justify-between gap-3">
              <p class="text-xs text-accent-yellow">I couldn't reach Challonge, so this is the bracket as I last saw it — results may have moved on since.</p>
              <button
                class="text-xs text-text-primary bg-bg-tertiary hover:bg-bg-tertiary/70 rounded-lg px-3 py-1.5 shrink-0"
                onClick={() => run({ refetchData: true })}
              >
                Try live
              </button>
            </div>
          </Show>

          <SetupPanel
            bracket={bracket}
            users={users}
            roster={roster}
            poolSize={poolSize}
            setPoolSize={setPoolSize}
            redraws={redraws}
            setRedraws={setRedraws}
            aliasMapReady={aliasMapReady}
            explainUnmatched={explainUnmatched}
            onOverride={handleOverride}
            onRefreshData={() => run({ refetchData: true })}
            busy={busy}
          />

          <div class="wc-tabs wc-reveal" style={{ '--wc-delay': '120ms' }}>
            <Tabs tabs={tabs} activeTab={activeTab()} onTabChange={setActiveTab} size="sm" />
          </div>

          <Switch>
            <Match when={activeTab() === 'overview'}>
              <OverviewTab {...viewProps} />
            </Match>
            <Match when={activeTab() === 'profile'}>
              <ProfileTab {...viewProps} selected={focusPlayer} onSelect={setFocusPlayer} />
            </Match>
            <Match when={activeTab() === 'players'}>
              <PlayersTab {...viewProps} selected={focusPlayer} onSelect={setFocusPlayer} />
            </Match>
            <Match when={activeTab() === 'bracket'}>
              <BracketTab {...viewProps} highlight={focusPlayer} setHighlight={setFocusPlayer} />
            </Match>
            <Match when={activeTab() === 'matches'}>
              <MatchesTab {...viewProps} focusMatch={focusMatch} setFocusMatch={setFocusMatch} />
            </Match>
            <Match when={activeTab() === 'h2h'}>
              <HeadToHeadTab
                {...viewProps}
                a={h2hA}
                b={h2hB}
                setA={(i: number | null) => {
                  setFocusMatch(null);
                  setH2hA(i);
                }}
                setB={(i: number | null) => {
                  setFocusMatch(null);
                  setH2hB(i);
                }}
                focusMatch={focusMatch}
                clearFocusMatch={() => setFocusMatch(null)}
              />
            </Match>
          </Switch>
        </Show>
      </div>
    </div>
  );
}

export default Tournament;
