// World Cup — data analysis tab for the 2026 TPG World Cup.
//
// Unlike the other Closest tabs this is not a map view: it pulls the live
// schedule/results from the official dashboard, matches every entrant to
// their tracker coverage, and Monte-Carlos the rest of the tournament to
// answer "what are the odds?" for every player, group and match.

import { createEffect, createMemo, createSignal, Match, onSettled, Show, Switch } from 'solid-js';
import type { Coordinate, Point } from '@tpg-kit/geo';
import type { User } from '@tpg-kit/import';
import { Tabs } from '@tpg-kit/ui';
import { usePageTitle } from '@tpg-kit/solid';
import { installedSite } from '@tpg-kit/shell';
import { siteApi } from '@tpg-kit/shell/api';
import { initWasm } from '@tpg-kit/geo-wasm';
import { fetchPlayers, fetchSubmissions } from '@tpg-kit/shell/sources';
import { getLandSeedPoolOfSize } from '@tpg-kit/targets';
import { loadOverrides, saveOverride } from '@tpg-kit/browser/players';
import { matchPlayers, buildDistanceRows, type WCData, type PlayerMatch, type SimResults, type DrawLuckResult, type WCAnalytics } from '@tpg-kit/worldcup';
import { simulateInWorker, lotteryInWorker, analyticsInWorker } from './client';
import { initTracker, trackerReady } from '@tpg-kit/shell/tracker';
import { playerSource } from '@tpg-kit/shell/settings';
import { ImportGate } from './worldcup/ImportGate';
import './worldcup/worldcup.css';
import { SetupPanel } from './worldcup/SetupPanel';
import { OverviewTab } from './worldcup/OverviewTab';
import { OddsTab } from './worldcup/OddsTab';
import { GroupsTab } from './worldcup/GroupsTab';
import { PlayersTab } from './worldcup/PlayersTab';
import { BracketTab } from './worldcup/BracketTab';
import { BribesTab } from './worldcup/BribesTab';
import { MatchesTab } from './worldcup/MatchesTab';
import { HeadToHeadTab } from './worldcup/HeadToHeadTab';

type Stage = 'idle' | 'data' | 'players' | 'matrix' | 'simulate' | 'luck' | 'ready' | 'error';

/** Where the cup's data is, as the site's Worker answers (@tpg-kit/client's WorldCupConfig). */
type CupConfig = Awaited<ReturnType<ReturnType<typeof siteApi>['worldcup']['fetchConfig']>>;

const ITERATIONS_KEY = 'tpg_wc_iterations';
const POOL_KEY = 'tpg_wc_poolsize';
const LOTTERY_KEY = 'tpg_wc_lottery';

function loadIntSetting(key: string, fallback: number): number {
  try {
    const v = parseInt(localStorage.getItem(key) ?? '', 10);
    if (Number.isFinite(v) && v > 0) return v;
  } catch {}
  return fallback;
}

export function WorldCup() {
  usePageTitle('TPG World Cup 2026', installedSite().name);
  const [data, setData] = createSignal<WCData | null>(null);
  const [users, setUsers] = createSignal<User[]>([]);
  const [playerMatches, setPlayerMatches] = createSignal<Map<string, PlayerMatch>>(new Map());
  const [rowsBySource, setRowsBySource] = createSignal<Map<string, Float64Array>>(new Map());
  const [seeds, setSeeds] = createSignal<Coordinate[]>([]);
  const [simResults, setSimResults] = createSignal<SimResults | null>(null);
  const [drawLuck, setDrawLuck] = createSignal<DrawLuckResult[] | null>(null);
  /** Player shown in the explorer — shared so other tabs can deep-link into it. */
  const [explorerPlayer, setExplorerPlayer] = createSignal('');
  /** Head-to-head pairing — lifted so matches/overview can deep-link a matchup. */
  const [h2hA, setH2hA] = createSignal('');
  const [h2hB, setH2hB] = createSignal('');
  /** Group to scroll-flash after a toGroup() jump. */
  const [focusGroup, setFocusGroup] = createSignal('');

  const [stage, setStage] = createSignal<Stage>('idle');
  const [stageDetail, setStageDetail] = createSignal('');
  const [stageProgress, setStageProgress] = createSignal<number | null>(null); // 0..1
  const [error, setError] = createSignal<string | null>(null);

  const [iterations, setIterationsRaw] = createSignal(loadIntSetting(ITERATIONS_KEY, 5000));
  const [poolSize, setPoolSizeRaw] = createSignal(loadIntSetting(POOL_KEY, 5000));
  const [lotterySims, setLotterySimsRaw] = createSignal(loadIntSetting(LOTTERY_KEY, 30000));
  // The lottery is results-blind, so it only needs to re-run when its actual
  // inputs change — not on every results refresh or iteration tweak.
  let lotteryCacheKey = '';

  const [activeTab, setActiveTab] = createSignal('overview');

  // Where the cup's data is: the organiser's page, the schedule CSV and the organiser's name, from
  // the site's Worker (they name a person, so they're never in the code). Asked once, when the
  // page opens; a failed ask is asked again by the next forecast, which reports the failure.
  const [config, setConfig] = createSignal<CupConfig | null>(null);
  let configLoad: Promise<CupConfig> | null = null;
  function loadConfig(): Promise<CupConfig> {
    configLoad ??= siteApi()
      .worldcup.fetchConfig()
      .then(
        (c) => {
          setConfig(c);
          return c;
        },
        (e) => {
          configLoad = null;
          throw e;
        },
      );
    return configLoad;
  }
  /** The live schedule and results, from the CSV the config names. */
  async function fetchWorldCupData(): Promise<WCData> {
    return siteApi().worldcup.fetchData(await loadConfig());
  }

  const busy = createMemo(() => {
    const s = stage();
    return s !== 'ready' && s !== 'error' && s !== 'idle';
  });

  // WC name → distance row (resolved through the current matching).
  const rowByName = createMemo(() => {
    const out = new Map<string, Float64Array | null>();
    const d = data();
    if (!d) return out;
    const matches = playerMatches();
    const rows = rowsBySource();
    for (const p of d.players) {
      const m = matches.get(p.name);
      out.set(p.name, m?.sourceId ? (rows.get(m.sourceId) ?? null) : null);
    }
    return out;
  });

  // Exact strength/performance/upset analytics — heavy (up to ~100M distance
  // comparisons at large pools), so it runs in the worker. Debounced: the
  // matrix updates several times during a pipeline run.
  // The effect hands the job its inputs and starts the wait; what it returns stops a wait that the
  // next matrix (or leaving the page) has overtaken. A worker that fails is warned about, and the
  // tabs go on without the analytics, as they do until the first answer.
  const [analytics, setAnalytics] = createSignal<WCAnalytics | null>(null);
  createEffect(
    () => {
      const d = data();
      const seedCount = seeds().length;
      const rows = rowByName();
      if (!d || seedCount === 0) return null;
      return { d, seedCount, rowArr: d.players.map((p) => rows.get(p.name) ?? null) };
    },
    (job) => {
      if (!job) return;
      const timer = setTimeout(() => {
        analyticsInWorker(job.d, job.rowArr, job.seedCount).then(
          (result) => {
            if (result) setAnalytics(result);
          },
          (e) => console.warn('[worldcup] the analytics failed:', e),
        );
      }, 150);
      return () => clearTimeout(timer);
    },
  );

  // One pipeline run at a time; a new run cancels the previous one.
  let runToken: { cancelled: boolean } = { cancelled: false };

  async function runForecast(options: { refetchData?: boolean } = {}) {
    runToken.cancelled = true;
    const token = { cancelled: false };
    runToken = token;
    setError(null);

    try {
      // 1. Live tournament data.
      let d = data();
      if (!d || options.refetchData) {
        setStage('data');
        setStageDetail('Fetching live results from the World Cup dashboard…');
        setStageProgress(null);
        d = await fetchWorldCupData();
        if (token.cancelled) return;
        setData(d);
      }

      // 2. Player data source + matching.
      setStage('players');
      setStageDetail('Matching players to tracker data…');
      await initWasm();
      let u = users();
      if (u.length === 0) {
        u = await fetchPlayers();
        if (token.cancelled) return;
        setUsers(u);
      }
      const matched = matchPlayers(
        d.players.map((p) => p.name),
        u,
        loadOverrides(),
      );
      if (token.cancelled) return;
      setPlayerMatches(matched);

      // 3. Land seed pool (generated at the requested size, cached per size).
      setStageDetail(`Sampling ${poolSize().toLocaleString('en-US')} land locations…`);
      const seedArr = await getLandSeedPoolOfSize(poolSize());
      if (token.cancelled) return;
      setSeeds(seedArr);

      // 4. Distance matrix — only for sources we haven't measured yet.
      const cached = rowsBySource();
      let rows = cached;
      const need = new Map<string, Point[]>();
      for (const m of matched.values()) {
        if (!m.sourceId || cached.has(m.sourceId) || need.has(m.sourceId)) continue;
        const points = await fetchSubmissions(m.sourceId);
        if (token.cancelled) return;
        if (points.length > 0) need.set(m.sourceId, points);
      }
      if (need.size > 0) {
        setStage('matrix');
        const newRows = await buildDistanceRows(
          need,
          seedArr,
          (p) => {
            setStageDetail(`Measuring coverage — ${p.playerName} (${Math.min(p.done + 1, p.total)}/${p.total})`);
            setStageProgress(p.total > 0 ? p.done / p.total : null);
          },
          token,
        );
        if (token.cancelled) return;
        // The rows as they are now, with the new ones: kept in hand for the simulation below, which
        // starts before the signal shows this write.
        rows = new Map(rowsBySource());
        for (const [k, v] of newRows) rows.set(k, v);
        setRowsBySource(rows);
      }

      // 5. Simulate the tournament.
      setStage('simulate');
      setStageDetail('Simulating tournaments…');
      setStageProgress(0);
      const rowArr = d.players.map((p) => {
        const m = matched.get(p.name);
        return m?.sourceId ? (rows.get(m.sourceId) ?? null) : null;
      });
      const results = await simulateInWorker(
        {
          players: d.players,
          rows: rowArr,
          seedCount: seedArr.length,
          matches: d.matches,
          groups: d.groups,
        },
        iterations(),
        (done, total) => {
          setStageDetail(`Simulating tournaments… ${done.toLocaleString('en-US')}/${total.toLocaleString('en-US')}`);
          setStageProgress(done / total);
        },
      );
      if (token.cancelled || !results) return;
      setSimResults(results);

      // 6. Draw luck — re-randomize the group lottery for the empirical null.
      const groupShape = [...d.groups.entries()].map(([g, members]) => `${g}:${members.join(',')}`).join('|');
      const matchedIds = [...matched.values()]
        .map((m) => m.sourceId ?? '∅')
        .sort()
        .join(',');
      const luckKey = `${poolSize()}|${lotterySims()}|${groupShape}|${matchedIds}`;
      if (luckKey !== lotteryCacheKey || !drawLuck()) {
        setStage('luck');
        setStageDetail('Re-running the draw lottery…');
        setStageProgress(0);
        const luck = await lotteryInWorker(
          {
            players: d.players,
            rows: rowArr,
            seedCount: seedArr.length,
            matches: d.matches,
            groups: d.groups,
          },
          lotterySims(),
          (done, total) => {
            setStageDetail(`Re-running the draw lottery… ${done}/${total} universes`);
            setStageProgress(done / total);
          },
        );
        if (token.cancelled || !luck) return;
        setDrawLuck(luck);
        lotteryCacheKey = luckKey;
      }
      setStage('ready');
      setStageProgress(null);
    } catch (e) {
      if (token.cancelled) return;
      console.error('[WorldCup] Forecast failed:', e);
      setError(e instanceof Error ? e.message : String(e));
      setStage('error');
    }
  }

  // Gate: with the tracker source active and nothing imported, every tab
  // would be empty — prompt for the one-time import instead of auto-running.
  const [trackerChecked, setTrackerChecked] = createSignal(false);
  const needsTrackers = createMemo(() => trackerChecked() && playerSource() === 'tracker' && !trackerReady());

  onSettled(() => {
    void (async () => {
      loadConfig().catch(() => {});
      await initTracker();
      setTrackerChecked(true);
      if (!(playerSource() === 'tracker' && !trackerReady())) {
        runForecast();
      }
    })();
  });

  function handleOverride(wcName: string, sourceId: string | null | undefined) {
    saveOverride(wcName, sourceId);
    runForecast();
  }

  function setIterations(n: number) {
    setIterationsRaw(n);
    try {
      localStorage.setItem(ITERATIONS_KEY, String(n));
    } catch {}
    runForecast();
  }

  function setPoolSize(n: number) {
    setPoolSizeRaw(n);
    try {
      localStorage.setItem(POOL_KEY, String(n));
    } catch {}
    // Rows are per-seed-pool: a new pool size invalidates all of them.
    setRowsBySource(new Map());
    runForecast();
  }

  function setLotterySims(n: number) {
    setLotterySimsRaw(n);
    try {
      localStorage.setItem(LOTTERY_KEY, String(n));
    } catch {}
    runForecast();
  }

  const syncedAt = createMemo(() => {
    const d = data();
    if (!d) return null;
    return new Date(d.fetchedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  });

  const tabs = [
    { id: 'overview', label: 'Overview' },
    { id: 'odds', label: 'Odds' },
    { id: 'groups', label: 'Groups' },
    { id: 'players', label: 'Players' },
    { id: 'bracket', label: 'Bracket' },
    { id: 'matches', label: 'Matches' },
    { id: 'h2h', label: 'Head to Head' },
    { id: 'bribes', label: 'Bribe Tracker™' },
  ];

  // Cross-tab navigation: names, groups and matchups link everywhere.
  const nav = {
    toPlayer: (name: string) => {
      setExplorerPlayer(name);
      setActiveTab('players');
    },
    toGroup: (group: string) => {
      setFocusGroup(group);
      setActiveTab('groups');
    },
    toMatchup: (a: string, b: string) => {
      setH2hA(a);
      setH2hB(b);
      setActiveTab('h2h');
    },
  };

  const viewProps = {
    data,
    odds: simResults,
    rowByName,
    seeds,
    playerMatches,
    analytics,
    drawLuck,
    nav,
  };

  return (
    <div class="h-full overflow-y-auto wc-page">
      <div class="max-w-7xl mx-auto p-4 space-y-4">
        {/* Masthead */}
        <div class="wc-reveal">
          <div class="flex flex-wrap items-end justify-between gap-3">
            <div class="flex items-center gap-3">
              <svg class="w-9 h-9 wc-trophy shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path
                  stroke-linecap="round"
                  stroke-linejoin="round"
                  stroke-width="1.5"
                  d="M8 21h8m-4-4v4m-5.45-4h10.9a2 2 0 001.99-2.2L18.4 4H5.6L4.56 14.8A2 2 0 006.55 17zM5.6 4H3a2 2 0 00-2 2v1a3 3 0 003 3m14.4-6H21a2 2 0 012 2v1a3 3 0 01-3 3"
                />
              </svg>
              <div>
                <h1 class="wc-display wc-gold-text text-3xl md:text-4xl font-extrabold uppercase tracking-wide leading-none">2026 TPG World Cup</h1>
                <p class="text-[10px] text-text-muted mt-1.5 tracking-[0.3em] uppercase flex items-center gap-2">
                  <span class="wc-live" />
                  <span>
                    Forecast studio ·{' '}
                    <a href={config()?.pageUrl} target="_blank" rel="noopener" class="text-accent-blue hover:underline normal-case tracking-normal">
                      official dashboard
                    </a>
                    <Show when={syncedAt()}> · synced {syncedAt()}</Show>
                  </span>
                </p>
              </div>
            </div>

            <Show when={data()}>
              {(d) => (
                <div class="flex flex-wrap gap-2 text-[11px] text-text-secondary">
                  <span class="wc-chip">
                    {d().players.length} players · {d().groups.size} groups
                  </span>
                  <span class="wc-chip">
                    Group stage {d().playedGroupMatches}/{d().totalGroupMatches}
                  </span>
                  <Show when={d().scheduledKnockoutMatches > 0}>
                    <span class="wc-chip">
                      Knockouts {d().playedKnockoutMatches}/{d().scheduledKnockoutMatches}
                    </span>
                  </Show>
                </div>
              )}
            </Show>
          </div>
          <div class="wc-rule mt-3" />
        </div>

        {/* First-run gate: the forecast is built from tracker coverage */}
        <Show when={needsTrackers()}>
          <ImportGate onImported={() => runForecast()} />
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
              <p class="text-xs text-accent-red">Something broke while building the forecast: {error()}</p>
              <button
                class="text-xs text-text-primary bg-bg-tertiary hover:bg-bg-tertiary/70 rounded-lg px-3 py-1.5 shrink-0"
                onClick={() => runForecast({ refetchData: true })}
              >
                Retry
              </button>
            </div>
          </Show>

          {/* Setup & player matching */}
          <SetupPanel
            data={data}
            users={users}
            playerMatches={playerMatches}
            iterations={iterations}
            setIterations={setIterations}
            poolSize={poolSize}
            setPoolSize={setPoolSize}
            lotterySims={lotterySims}
            setLotterySims={setLotterySims}
            onOverride={handleOverride}
            onRefreshData={() => runForecast({ refetchData: true })}
            onRerun={() => runForecast()}
            busy={busy}
          />

          {/* Analysis tabs */}
          <div class="wc-tabs wc-reveal" style={{ '--wc-delay': '120ms' }}>
            <Tabs tabs={tabs} activeTab={activeTab()} onTabChange={setActiveTab} size="sm" />
          </div>

          <Switch>
            <Match when={activeTab() === 'overview'}>
              <OverviewTab {...viewProps} />
            </Match>
            <Match when={activeTab() === 'odds'}>
              <OddsTab {...viewProps} />
            </Match>
            <Match when={activeTab() === 'groups'}>
              <GroupsTab {...viewProps} focusGroup={focusGroup} />
            </Match>
            <Match when={activeTab() === 'players'}>
              <PlayersTab {...viewProps} selectedPlayer={explorerPlayer} onSelectPlayer={setExplorerPlayer} />
            </Match>
            <Match when={activeTab() === 'bracket'}>
              <BracketTab {...viewProps} />
            </Match>
            <Match when={activeTab() === 'matches'}>
              <MatchesTab {...viewProps} />
            </Match>
            <Match when={activeTab() === 'h2h'}>
              <HeadToHeadTab {...viewProps} a={h2hA} b={h2hB} setA={setH2hA} setB={setH2hB} />
            </Match>
            <Match when={activeTab() === 'bribes'}>
              <BribesTab
                {...viewProps}
                organiser={() => config()?.organiser}
                onPick={(name) => {
                  setExplorerPlayer(name);
                  setActiveTab('players');
                }}
              />
            </Match>
          </Switch>
        </Show>
      </div>
    </div>
  );
}

export default WorldCup;
