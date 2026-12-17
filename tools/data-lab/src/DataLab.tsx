/**
 * /labs/data — the Data Lab: was the draw fair?
 *
 * Takes every finished round of official TPG, puts each target on a continent,
 * and tests the result against a stated null. Two questions, kept apart because
 * the evidence for them is of very different quality (see `audit.ts`):
 * WHAT got picked, which depends on the land model, and WHAT ORDER it came in,
 * which is tested by shuffling the real rounds and so depends on nothing.
 *
 * Map-first shell borrowed from the Analysis Lab next door: full-bleed map,
 * one right rail on desktop, top bar + bottom sheet on mobile.
 *
 * The page is deliberately not an accusation. "Uniform over land" is a naive
 * baseline — Street View coverage alone breaks it — and the copy says so every
 * time it reports a rejection.
 */
import { createDeferred, createEffect, createMemo, createSignal, For, onCleanup, Show } from 'solid-js';
import { Map as MapComponent, MapDisplayOptions, LayerIcons } from '@tpg-kit/map';
import { BatchedCircleLayer, BatchedArcLayer, GeoJsonAreaLayer, type CircleGroup } from '@tpg-kit/map';
import { Modal } from '@tpg-kit/ui';
import { useIsMobile } from '@tpg-kit/solid';
import { usePageTitle } from '@tpg-kit/solid';
import { installedSite } from '@tpg-kit/shell';
import { formatCoordinate } from '@tpg-kit/geo';
import { formatDistance } from '@tpg-kit/shell/settings';
import { formatInterval, formatP, type PermutationResult } from './stats/tests';
import { distance } from '@tpg-kit/geo';
import type { Game, Round } from '@tpg-kit/board';
import { siteApi } from '@tpg-kit/shell/api';
import { checkCompliance, median, ruleFor, type RadiusOf, type RuleRound } from './rules';
import { buildLandPool, simulateUnderRule, type LandPool, type SimulationResult } from './simulate';
import {
  CONTINENTS,
  CONTINENT_COLORS,
  loadContinentIndex,
  type Continent,
  type ContinentIndex,
  type ContinentModel,
  type NullModel,
} from './continents';
import { auditRounds, headline, type AuditResult, type ContinentRow } from './audit';
import type { Point } from '@tpg-kit/geo';

const SECTION_LABEL = 'text-[10px] font-semibold uppercase tracking-wider text-text-muted';
const PANEL = 'bg-bg-secondary/90 backdrop-blur-md border border-white/10 rounded-xl shadow-2xl';

/** World TPG — the only official game whose targets can land on any continent. */
const DEFAULT_GAME = 1;

/**
 * Uniform-over-land points backing the rule-aware simulation.
 *
 * 12 000 pins a continent's share to about ±0.4%, against sampling noise of
 * ±2.5% in the 300-odd real rounds it gets compared with — so the pool is an
 * order finer than the thing it measures, and paying for more would only buy
 * seconds of staring at a progress bar.
 */
const POOL_SIZE = 12000;
/**
 * Synthetic seasons per run. Fixed seeds: the same data, the same p-value.
 *
 * 100 000 rather than 20 000 because this is the number that genuinely buys
 * precision — it puts the smallest reportable p at 1 in 100 001 and roughly
 * halves the error bar on every p-value. It does *not* narrow the null
 * intervals: those are the spread of a fair draw, a property of the null
 * itself, and no amount of resampling shrinks them.
 */
const SIM_RUNS = 100000;
const POOL_SEED = 0x5eed1a11;
const SIM_SEED = 0x51a7ed;

const KEYS = {
  continentModel: 'tpg_labs_data_continent_model',
  nullModel: 'tpg_labs_data_null_model',
  game: 'tpg_labs_data_game',
};

const VERDICT_STYLE: Record<string, { text: string; bg: string; dot: string; word: string }> = {
  fair: { text: 'text-accent-green', bg: 'bg-accent-green/10', dot: '#22c55e', word: 'Looks fair' },
  suspect: { text: 'text-accent-orange', bg: 'bg-accent-orange/10', dot: '#f97316', word: 'Something’s off' },
  rigged: { text: 'text-accent-red', bg: 'bg-accent-red/10', dot: '#ef4444', word: 'Not a fair draw' },
  thin: { text: 'text-text-muted', bg: 'bg-white/5', dot: '#94a3b8', word: 'Too little data' },
};

const readStored = (key: string, fallback: string): string => {
  try {
    return localStorage.getItem(key) ?? fallback;
  } catch {
    return fallback;
  }
};
const store = (key: string, value: string) => {
  try {
    localStorage.setItem(key, value);
  } catch { /* private mode — the page still works, it just forgets */ }
};

/** "1.4× over" / "2.4× under" / "dead on". */
function ratioWord(ratio: number): string {
  if (!Number.isFinite(ratio) || ratio === 0) return 'never';
  if (Math.abs(ratio - 1) < 0.05) return 'dead on';
  return ratio > 1 ? `${ratio.toFixed(1)}× over` : `${(1 / ratio).toFixed(1)}× under`;
}

/** The games' list before it arrives, and when it can't be fetched. */
const NO_GAMES: Game[] = [];

/** The land model, with the choice it answers. */
interface IndexAnswer {
  model: ContinentModel | null;
  index: ContinentIndex | null;
  failed: boolean;
}
const NO_INDEX: IndexAnswer = { model: null, index: null, failed: false };

/** A game's rounds, with the game they're of. */
interface RoundsAnswer {
  game: number | null;
  rounds: Round[];
  failed: boolean;
}
const NO_ROUNDS: RoundsAnswer = { game: null, rounds: [], failed: false };

/** The exclusion radii read off submissions, with the rounds they were asked for. */
interface RadiiAnswer {
  of: Round[] | null;
  radii: Map<string, number>;
}
const NO_RADII = new Map<string, number>();

/** What a simulation is asked: the land, how long a season is, and the rule it ran under. */
interface SimQuestion {
  index: ContinentIndex;
  n: number;
  radii: number[];
  lapse: number;
}

export function DataLab() {
  usePageTitle('Data Lab', installedSite().name);
  const isMobile = useIsMobile();

  // ── choices ──
  const [gameId, setGameId] = createSignal<number>(Number(readStored(KEYS.game, String(DEFAULT_GAME))) || DEFAULT_GAME);
  const [continentModel, setContinentModelRaw] = createSignal<ContinentModel>(
    readStored(KEYS.continentModel, 'split') === 'whole' ? 'whole' : 'split',
  );
  const [nullModel, setNullModelRaw] = createSignal<NullModel>(
    (['area', 'population', 'rule'] as const).find(m => m === readStored(KEYS.nullModel, 'rule')) ?? 'rule',
  );
  const setContinentModel = (m: ContinentModel) => { setContinentModelRaw(m); store(KEYS.continentModel, m); };
  const setNullModel = (m: NullModel) => { setNullModelRaw(m); store(KEYS.nullModel, m); };
  // The game is stored as the page opens and whenever it changes. The three choices are read from
  // storage as the signals above are made, so nothing is saved over them before they're read.
  createEffect(gameId, id => store(KEYS.game, String(id)));
  /**
   * Seasons are a multi-select, not a radio: the rules changed between seasons
   * 4 and 5, so "everything except the season with the new rule" is a question
   * worth being able to ask. Empty means all of them.
   *
   * Season numbers don't mean the same thing across games, so the picker starts
   * over with the game.
   */
  const [seasons, setSeasons] = createSignal<number[]>(() => {
    gameId();
    return [];
  });
  const toggleSeason = (s: number) => {
    setSeasons(current => {
      // Coming from "All", clicking one season means *only* that season.
      if (current.length === 0) return [s];
      const next = current.includes(s) ? current.filter(x => x !== s) : [...current, s].sort((a, b) => a - b);
      return next;
    });
  };

  // ── view state ──
  const [setupCollapsed, setSetupCollapsed] = createSignal(false);
  // Mobile: the expanded setup panel and the sheet compete for the same space,
  // so unfolding the setup closes the sheet.
  const [sheetOpen, setSheetOpen] = createSignal<boolean>(prev => (isMobile() && !setupCollapsed() ? false : (prev ?? false)));
  const [focused, setFocused] = createSignal<Continent | null>(null);
  const [selectedRound, setSelectedRound] = createSignal<number | null>(null);
  const [methodOpen, setMethodOpen] = createSignal(false);
  const [showTargets, setShowTargets] = createSignal(true);
  const [showOrder, setShowOrder] = createSignal(false);
  const [showTint, setShowTint] = createSignal(false);
  // The layer menu's three rows, made once. The menu keeps a row by the object it's handed, so a list
  // written anew at every toggle would have it build all three rows again, the switch just pressed
  // among them. Each row reads its own switch where the menu draws it.
  const mapLayers = [
    {
      id: 'targets',
      label: 'Round targets',
      description: 'Every audited round, coloured by continent',
      get checked() {
        return showTargets();
      },
      onChange: setShowTargets,
      icon: LayerIcons.points,
      color: '#f97316',
    },
    {
      id: 'order',
      label: 'Round order',
      description: 'A line from each round to the next — what the hop test measures',
      get checked() {
        return showOrder();
      },
      onChange: setShowOrder,
      icon: LayerIcons.paths,
      color: '#22c55e',
    },
    {
      id: 'tint',
      label: 'Continent shading',
      description: 'The exact polygons the land areas are measured from',
      get checked() {
        return showTint();
      },
      onChange: setShowTint,
      icon: LayerIcons.voronoi,
      color: '#06b6d4',
    },
  ];

  // ── data ──
  //
  // Each request is a deferred async memo with a loading value, and its answer says what it
  // answers. Nothing here waits at a boundary: the page's one loading line stands where the
  // verdict will be, while the map, the header, the setup and the phone's bar show what they have,
  // so "still loading" is read from the answers (`loading`, `index`). A failure is caught where the
  // request is made: it's warned about, and the answer says it failed.

  // The games fill the picker in when they arrive.
  const games = createDeferred<Game[]>(
    () => siteApi().games.fetchGames().catch(e => {
      console.warn('[labs/data] games list failed:', e);
      return NO_GAMES;
    }),
    { loadingValue: NO_GAMES },
  );

  // The land model — one download, shared with the Host generator's cache.
  const indexAnswer = createDeferred<IndexAnswer>(
    () => {
      const model = continentModel();
      return loadContinentIndex(model).then(
        (index): IndexAnswer => ({ model, index, failed: false }),
        (e): IndexAnswer => {
          console.warn('[labs/data] country boundaries failed:', e);
          return { model, index: null, failed: true };
        },
      );
    },
    { loadingValue: NO_INDEX },
  );
  /** The land model of the choice as it stands: null while it loads (the other choice's isn't used). */
  const index = createMemo(() => {
    const answer = indexAnswer();
    return answer.model === continentModel() ? answer.index : null;
  });

  // While another game's rounds load, the last game's stay, and its verdict with them.
  const roundsAnswer = createDeferred<RoundsAnswer>(
    () => {
      const game = gameId();
      return siteApi().games.fetchRounds(game).then(
        (rounds): RoundsAnswer => ({ game, rounds, failed: false }),
        (e): RoundsAnswer => {
          console.warn('[labs/data] rounds failed:', e);
          return { game, rounds: [], failed: true };
        },
      );
    },
    { loadingValue: NO_ROUNDS },
  );
  const rounds = () => roundsAnswer().rounds;
  const loading = () => roundsAnswer().game !== gameId();

  const error = createMemo(() => {
    const r = roundsAnswer();
    if (r.failed && r.game === gameId()) return 'Could not reach the official TPG API. Try again in a moment.';
    const i = indexAnswer();
    if (i.failed && i.model === continentModel()) return 'Could not load the country boundaries this audit measures against.';
    return null;
  });

  const seasonsAvailable = createMemo(() =>
    [...new Set(rounds().filter(r => !r.ongoing).map(r => r.season))].sort((a, b) => a - b),
  );

  const filteredRounds = createMemo(() => {
    const picked = seasons();
    return picked.length === 0 ? rounds() : rounds().filter(r => picked.includes(r.season));
  });

  /**
   * Exclusion radii for rounds whose rule is "the last round's median
   * submission distance" — the only ones that need a network round-trip. Keyed
   * off the whole game rather than the season filter so switching seasons
   * doesn't refetch, and the games API caches finished rounds permanently.
   */
  const medianRounds = createMemo(() =>
    rounds().filter(r => !r.ongoing && ruleFor(r.game, r.season)?.kind === 'median-submissions'),
  );
  const radiiAnswer = createDeferred<RadiiAnswer>(
    () => {
      const needed = medianRounds();
      if (needed.length === 0) return { of: needed, radii: NO_RADII };
      // Other rounds asked for: this run stops at its next batch, and its answer is dropped.
      let cancelled = false;
      onCleanup(() => { cancelled = true; });
      return (async (): Promise<RadiiAnswer> => {
        const found = new Map<string, number>();
        const BATCH = 6;
        for (let i = 0; i < needed.length && !cancelled; i += BATCH) {
          await Promise.all(needed.slice(i, i + BATCH).map(async r => {
            try {
              const subs = await siteApi().games.fetchRoundSubmissions(r.game, r.number, false);
              const distances = subs.map(s =>
                distance(r.target, { lat: s.latitude, lng: s.longitude }));
              const m = median(distances);
              if (m !== null) found.set(`${r.game}:${r.number}`, m);
            } catch (e) {
              // A round we can't score just leaves its rule unknown, which the
              // compliance panel reports rather than papering over.
              console.warn(`[labs/data] submissions for round ${r.number} failed:`, e);
            }
          }));
        }
        return { of: needed, radii: found };
      })();
    },
    { loadingValue: { of: null, radii: NO_RADII } },
  );
  /** True from the moment other rounds need their radii until those are in. */
  const radiiLoading = () => radiiAnswer().of !== medianRounds();
  /** The radii of the rounds as they stand: none while they load (the last rounds' aren't used). */
  const radii = () => (radiiLoading() ? NO_RADII : radiiAnswer().radii);

  const radiusOf: RadiusOf = round => {
    const rule = ruleFor(round.game, round.season);
    if (!rule) return null;
    if (rule.kind === 'fixed') return rule.km;
    return radii().get(`${round.game}:${round.number}`) ?? null;
  };

  /** The rules in force across the current selection, for the panel heading. */
  const rulesInScope = createMemo(() => {
    const seen = new Map<string, string>();
    for (const r of filteredRounds()) {
      const rule = ruleFor(r.game, r.season);
      if (rule) seen.set(rule.kind, rule.label);
    }
    return [...seen.values()];
  });

  // ── the rule-aware null: whole synthetic seasons, simulated ──

  /** How many rounds a synthetic season should have, without needing the audit. */
  const placedCount = createMemo(() => {
    const idx = index();
    if (!idx) return 0;
    return filteredRounds().filter(
      r => !r.ongoing && !r.water && idx.at(r.target.lng, r.target.lat) !== null,
    ).length;
  });

  /** The radii the real draw actually ran under — the simulation reuses them. */
  const observedRadii = createMemo(() => {
    const values: number[] = [];
    for (const r of filteredRounds()) {
      if (r.ongoing) continue;
      const km = radiusOf({
        game: r.game, number: r.number, season: r.season,
        lat: r.target.lat, lng: r.target.lng,
      });
      if (km !== null && km > 0) values.push(km);
    }
    return values;
  });

  /**
   * Compliance computed straight from the rounds, deliberately *not* read off
   * `result()`.
   *
   * The simulation needs the lapse rate, and the lapse rate used to come from
   * the audit — which consumes the simulation. That circle isn't an infinite
   * loop (the values settle) but it did make the effect re-fire as each input
   * arrived, running the whole 12-second simulation three times over before the
   * page came up. Deriving it independently costs one cheap pass and breaks the
   * cycle.
   */
  const chainRounds = createMemo<RuleRound[]>(() =>
    filteredRounds()
      .filter(r => !r.ongoing)
      .map(r => ({
        game: r.game,
        number: r.number,
        season: r.season,
        lat: r.target.lat,
        lng: r.target.lng,
      }))
      .sort((a, b) => (a.game - b.game) || (a.number - b.number)),
  );

  const breachRate = createMemo(() => {
    const c = checkCompliance(chainRounds(), radiusOf);
    return c.checked > 0 ? c.violations / c.checked : 0;
  });

  /** What to simulate: null when there's nothing to, or while what it needs is still loading. */
  const simQuestion = createMemo<SimQuestion | null>(() => {
    const idx = index();
    if (!idx || nullModel() !== 'rule') return null;
    const n = placedCount();
    const observed = observedRadii();
    const lapse = breachRate();
    if (n < 5 || observed.length === 0) return null;
    // Season 5's radii arrive over the network. Starting before they land would
    // simulate the wrong rule and then have to do the whole thing again.
    if (radiiLoading()) return null;
    return { index: idx, n, radii: observed, lapse };
  });

  // The land pool depends on where continents end, so it's kept with the land model it was drawn from.
  let landPool: { index: ContinentIndex; pool: LandPool } | null = null;

  // A run's answer and its progress carry the question they're of, so both are gone the moment the
  // question changes, not a flush later when the next run starts.
  const [simulated, setSimulated] = createSignal<{ of: SimQuestion; sample: SimulationResult } | null>(null);
  const [runProgress, setRunProgress] = createSignal<{ of: SimQuestion; label: string; done: number; total: number } | null>(null);
  const sample = createMemo(() => {
    const s = simulated();
    return s && s.of === simQuestion() ? s.sample : null;
  });
  // A question with no word from its run yet shows where the run starts, from the flush it is asked:
  // the land sampled first unless this land model's pool is in hand. None once it has answered.
  const simProgress = createMemo(() => {
    const q = simQuestion();
    if (!q) return null;
    const p = runProgress();
    if (p && p.of === q) return p;
    const s = simulated();
    if (s && s.of === q) return null;
    return landPool?.index === q.index
      ? { of: q, label: 'Simulating seasons', done: 0, total: SIM_RUNS }
      : { of: q, label: 'Sampling land', done: 0, total: POOL_SIZE };
  });

  // The simulation runs in chunks, reports its progress and can be called off: the effect starts
  // it and returns what calls it off. It writes nothing itself: the run starts once this flush is
  // done (its first chunk reports before it yields), and what shows until then is `simProgress`'s.
  createEffect(simQuestion, question => {
    if (!question) return;
    let cancelled = false;
    const progress = (label: string) => (done: number, total: number) => {
      if (!cancelled) setRunProgress({ of: question, label, done, total });
    };
    void (async () => {
      await Promise.resolve();
      if (cancelled) return;
      let pool = landPool?.index === question.index ? landPool.pool : null;
      if (!pool) {
        pool = await buildLandPool(question.index, POOL_SIZE, POOL_SEED, progress('Sampling land'));
        if (cancelled) return;
        landPool = { index: question.index, pool };
        progress('Simulating seasons')(0, SIM_RUNS);
      }
      const run = await simulateUnderRule(
        pool,
        { n: question.n, radii: question.radii, lapseRate: question.lapse, runs: SIM_RUNS, seed: SIM_SEED },
        progress('Simulating seasons'),
      );
      if (cancelled) return;
      setSimulated({ of: question, sample: run });
      setRunProgress(null);
    })();
    return () => { cancelled = true; };
  });

  const result = createMemo<AuditResult | null>(() => {
    const idx = index();
    if (!idx || filteredRounds().length === 0) return null;
    return auditRounds(filteredRounds(), idx, {
      nullModel: nullModel(),
      radiusOf,
      nullSample: nullModel() === 'rule' ? sample() : null,
    });
  });

  const verdict = createMemo(() => {
    const r = result();
    return r ? headline(r, nullModel()) : null;
  });

  /**
   * A game that only ever draws inside one country (US TPG) makes the continent
   * test a foregone conclusion. Say so rather than reporting a p-value of zero
   * as if it meant something.
   */
  const singleContinent = createMemo(() => {
    const r = result();
    if (!r || r.n === 0) return false;
    return Math.max(...r.rows.map(row => row.observed)) / r.n >= 0.9;
  });

  /** The three nulls side by side, when all three have something to say. */
  const threeNulls = createMemo(() => {
    const r = result();
    return r?.simulatedOrder && r.constrained && !r.constrained.degenerate
      ? { free: r, constrained: r.constrained, simulated: r.simulatedOrder }
      : null;
  });

  const gameName = createMemo(() => games().find(g => g.id === gameId())?.name ?? 'TPG');

  // ── map ──

  const circleGroups = createMemo<CircleGroup[]>(() => {
    const r = result();
    if (!r || !showTargets()) return [];
    const only = focused();
    return CONTINENTS.map(continent => ({
      id: continent,
      color: CONTINENT_COLORS[continent],
      opacity: only && only !== continent ? 0.12 : 0.85,
      points: r.rounds
        .filter(x => x.continent === continent)
        .map<Point>(x => ({
          lat: x.lat,
          lng: x.lng,
          description: `Round ${x.number} · ${x.country}`,
        })),
    })).filter(g => g.points.length > 0);
  });

  /** One arc per consecutive pair — the shape the hop test is measuring. */
  const orderArcs = createMemo(() => {
    const r = result();
    if (!r || !showOrder()) return [];
    const seq = focused() ? r.rounds.filter(x => x.continent === focused()) : r.rounds;
    return seq.slice(1).map((round, i) => ({
      start: { lat: seq[i].lat, lng: seq[i].lng },
      end: { lat: round.lat, lng: round.lng },
      color: CONTINENT_COLORS[round.continent],
      opacity: 0.28,
    }));
  });

  /** Countries tinted by their continent, clipped exactly as the maths clips. */
  const tintLayers = createMemo(() => {
    const idx = index();
    if (!idx || !showTint()) return [];
    return CONTINENTS.map(continent => ({
      continent,
      color: CONTINENT_COLORS[continent],
      data: {
        type: 'FeatureCollection' as const,
        features: idx.featuresOf(continent),
      },
    }));
  });

  const selected = createMemo(() => {
    const n = selectedRound();
    return n === null ? null : (result()?.rounds.find(r => r.number === n) ?? null);
  });

  // ── pieces ──

  const toggle = <T,>(
    value: T,
    current: T,
    onPick: (v: T) => void,
    label: string,
    hint?: string,
  ) => (
    <button
      type="button"
      class={`flex-1 px-2 py-1.5 rounded-lg text-[11px] transition-colors ${
        current === value
          ? 'bg-accent-blue/20 text-accent-blue border border-accent-blue/40'
          : 'bg-white/5 text-text-secondary border border-transparent hover:bg-white/10'
      }`}
      title={hint}
      onClick={() => onPick(value)}
    >
      {label}
    </button>
  );

  const setupSummary = () => (
    <>
      <span class={SECTION_LABEL}>{gameName()}</span>
      <span class="text-xs text-text-secondary truncate">
        {seasons().length === 0
          ? 'all seasons'
          : seasons().length === 1
            ? `season ${seasons()[0]}`
            : `S${seasons().join(', S')}`} ·{' '}
        {continentModel() === 'split' ? 'split' : 'whole'} ·{' '}
        {nullModel() === 'area' ? 'by land' : 'by people'}
      </span>
      <svg class="w-3.5 h-3.5 text-text-muted ml-auto shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
        <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M19 9l-7 7-7-7" />
      </svg>
    </>
  );

  const setupPanel = (maxH: string) => (
    <div class={`${PANEL} overflow-hidden flex flex-col ${maxH}`}>
      <div
        class="flex items-center gap-2 px-3 py-2 border-b border-white/10 shrink-0 cursor-pointer hover:bg-white/5 transition-colors"
        onClick={() => setSetupCollapsed(true)}
      >
        <span class={SECTION_LABEL}>The draw</span>
        <svg class="w-3.5 h-3.5 text-text-muted ml-auto" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M5 15l7-7 7 7" />
        </svg>
      </div>
      <div class="overflow-y-auto px-3 py-3 space-y-3">
        <div>
          <div class={`${SECTION_LABEL} mb-1.5`}>Game</div>
          <select
            class="w-full bg-bg-tertiary border border-white/10 rounded px-2 py-1.5 text-xs text-text-primary focus:outline-none focus:border-accent-blue/50"
            value={String(gameId())}
            onChange={e => setGameId(Number(e.currentTarget.value))}
          >
            <For each={games()}>{g => <option value={String(g.id)}>{g.name}</option>}</For>
          </select>
        </div>

        <Show when={seasonsAvailable().length > 1}>
          <div>
            <div class={`${SECTION_LABEL} mb-1.5 flex items-center gap-1.5`}>
              Seasons
              <span class="normal-case font-normal tracking-normal text-text-muted">
                — pick any combination
              </span>
            </div>
            <div class="flex flex-wrap gap-1">
              <button
                type="button"
                class={`px-2 py-1 rounded-md text-[11px] transition-colors ${
                  seasons().length === 0
                    ? 'bg-accent-blue/20 text-accent-blue'
                    : 'bg-white/5 text-text-secondary hover:bg-white/10'
                }`}
                onClick={() => setSeasons([])}
              >
                All
              </button>
              <For each={seasonsAvailable()}>
                {s => (
                  <button
                    type="button"
                    class={`px-2 py-1 rounded-md text-[11px] transition-colors ${
                      seasons().includes(s)
                        ? 'bg-accent-blue/20 text-accent-blue'
                        : seasons().length === 0
                          ? 'bg-white/5 text-text-secondary hover:bg-white/10'
                          : 'bg-white/5 text-text-muted hover:bg-white/10'
                    }`}
                    title={
                      ruleFor(gameId(), s)
                        ? `Season ${s} — ${ruleFor(gameId(), s)?.label}`
                        : `Season ${s}`
                    }
                    onClick={() => toggleSeason(s)}
                  >
                    S{s}
                  </button>
                )}
              </For>
              <Show when={seasons().length > 0}>
                <button
                  type="button"
                  class="px-2 py-1 rounded-md text-[11px] text-text-muted hover:text-text-primary transition-colors"
                  onClick={() => setSeasons([])}
                >
                  clear
                </button>
              </Show>
            </div>
            <Show when={seasons().length === 0 && seasonsAvailable().some(s => ruleFor(gameId(), s))}>
              <p class="mt-1.5 text-[11px] text-text-muted leading-relaxed">
                The exclusion rule changed between seasons — pick them apart to audit one rule at a
                time.
              </p>
            </Show>
          </div>
        </Show>

        <div>
          <div class={`${SECTION_LABEL} mb-1.5`}>Where continents end</div>
          <div class="flex gap-1">
            {toggle('split' as ContinentModel, continentModel(), setContinentModel, 'Split at the Urals', 'Russia, Turkey and Egypt divided along the conventional lines')}
            {toggle('whole' as ContinentModel, continentModel(), setContinentModel, 'Whole countries', 'Natural Earth’s filing — all of Russia counts as Europe')}
          </div>
          <p class="mt-1.5 text-[11px] text-text-muted leading-relaxed">
            {continentModel() === 'split'
              ? 'Siberia counts as Asia, so Europe is the ~10 M km² most people mean by it.'
              : 'All 16.9 M km² of Russia counts as Europe — Vladivostok included. This one choice can flip the verdict.'}
          </p>
        </div>

        <div>
          <div class={`${SECTION_LABEL} mb-1.5`}>Fair would mean</div>
          <div class="flex gap-1">
            {toggle('rule' as NullModel, nullModel(), setNullModel, 'Land + the rule', 'Simulated seasons that obey the exclusion rule')}
            {toggle('area' as NullModel, nullModel(), setNullModel, 'Even over land', 'Every km² of land equally likely, rule ignored')}
          </div>
          <div class="flex gap-1 mt-1">
            {toggle('population' as NullModel, nullModel(), setNullModel, 'Where people live', 'Chance of a continent tracks its population')}
          </div>
          <p class="mt-1.5 text-[11px] text-text-muted leading-relaxed">
            {nullModel() === 'rule'
              ? 'Whole seasons simulated under the draw’s own exclusion rule. The rule makes small, isolated continents easier to reach than plain area says, so this is the yardstick that actually applies.'
              : nullModel() === 'area'
                ? 'Every square kilometre outside Antarctica equally likely — the rule ignored. Useful for seeing what the rule is worth, not for judging the draw.'
                : 'A continent comes up as often as it holds people — the natural excuse for “nowhere” rounds being rare.'}
          </p>
          <Show when={nullModel() === 'rule' && rulesInScope().length === 0}>
            <p class="mt-1 text-[11px] text-accent-orange leading-relaxed">
              No exclusion rule is known for this selection, so there's nothing to simulate — the
              plain land shares are used instead.
            </p>
          </Show>
        </div>

        <button
          type="button"
          class="w-full text-[11px] px-2 py-1.5 rounded-lg bg-white/5 text-text-secondary hover:bg-white/10 hover:text-text-primary transition-colors"
          onClick={() => setMethodOpen(true)}
        >
          How this is calculated
        </button>
      </div>
    </div>
  );

  const continentRow = (row: ContinentRow) => {
    const isFocused = () => focused() === row.continent;
    // The bar is centred on 1×; 3× fills the half-width, and anything past that
    // is clamped so one wild continent can't squash the rest flat.
    const width = () => Math.min(50, (Math.abs(Math.log(Math.max(row.ratio, 0.01)) / Math.log(3)) * 50));
    const over = () => row.ratio >= 1;
    return (
      <button
        type="button"
        class={`w-full text-left px-2 py-1.5 rounded-lg transition-colors ${
          isFocused() ? 'bg-white/10' : 'hover:bg-white/5'
        }`}
        onClick={() => setFocused(isFocused() ? null : row.continent)}
      >
        <div class="flex items-center gap-2">
          <span class="w-2 h-2 rounded-full shrink-0" style={{ background: CONTINENT_COLORS[row.continent] }} />
          <span class="text-xs text-text-primary truncate">{row.continent}</span>
          <span class="ml-auto text-xs text-text-primary font-mono shrink-0">{row.observed}</span>
          <span
            class="text-[10px] text-text-muted font-mono shrink-0 w-24 text-right"
            title={`A fair draw gives ${row.continent} ${formatInterval(row.nullInterval)} rounds 98% of the time`}
          >
            /{row.expected.toFixed(1)}{' '}
            <span class="opacity-70">[{formatInterval(row.nullInterval)}]</span>
          </span>
        </div>
        <div class="mt-1 flex items-center gap-2">
          <div class="relative flex-1 h-1.5 rounded-full bg-white/5 overflow-hidden">
            <span class="absolute inset-y-0 left-1/2 w-px bg-white/20" />
            <span
              class="absolute inset-y-0 rounded-full"
              style={{
                background: CONTINENT_COLORS[row.continent],
                opacity: 0.75,
                left: over() ? '50%' : `${50 - width()}%`,
                width: `${width()}%`,
              }}
            />
          </div>
          <span
            class={`text-[10px] font-mono shrink-0 w-20 text-right ${
              row.pAdjusted < 0.05 ? 'text-accent-orange' : 'text-text-muted'
            }`}
            title={`98% CI on the observed rate: ${row.ratioInterval[0].toFixed(2)}×–${row.ratioInterval[1].toFixed(2)}×`}
          >
            {ratioWord(row.ratio)}
          </span>
        </div>
        <div class="mt-0.5 text-[10px] text-text-muted">
          98% CI {row.ratioInterval[0].toFixed(2)}×–{row.ratioInterval[1].toFixed(2)}×
          <Show when={row.pAdjusted < 0.05}>
            {' '}· p {formatP(row.pAdjusted)} after correcting for testing all six
          </Show>
          <Show when={row.pAdjusted >= 0.05 && row.ratioInterval[0] <= 1 && row.ratioInterval[1] >= 1}>
            {' '}· spans 1×, so consistent with fair
          </Show>
        </div>
      </button>
    );
  };

  const orderTest = (
    title: string,
    detail: string,
    result: PermutationResult,
    format: (value: number) => string,
  ) => (
    <div class="px-2 py-1.5">
      <div class="flex items-center gap-2">
        <span class="text-xs text-text-primary">{title}</span>
        <span
          class={`ml-auto text-[10px] font-mono ${result.p < 0.05 ? 'text-accent-orange' : 'text-text-muted'}`}
          title={
            result.trials > 0
              ? `Monte-Carlo p, 98% CI ${result.pInterval[0].toExponential(1)}–${result.pInterval[1].toExponential(1)} from ${result.trials.toLocaleString('en-US')} resamples`
              : undefined
          }
        >
          {result.trials > 0 ? `p ${formatP(result.p)}` : '—'}
        </span>
      </div>
      <div class="mt-0.5 flex items-baseline gap-2 flex-wrap">
        <span class="text-sm text-text-primary font-mono">{format(result.observed)}</span>
        <span class="text-[11px] text-text-muted">
          vs {format(result.expected)} by chance
          <Show when={Number.isFinite(result.interval[0])}>
            {' '}(98% of draws land in {format(result.interval[0])}–{format(result.interval[1])})
          </Show>
        </span>
      </div>
      <p class="mt-0.5 text-[10px] text-text-muted leading-relaxed">{detail}</p>
    </div>
  );

  const resultsBody = () => (
    <div class="px-1.5 pt-1.5 pb-3 space-y-2">
      <Show when={verdict()}>
        {v => {
          const style = () => VERDICT_STYLE[v().verdict];
          return (
            <div class={`rounded-lg px-2.5 py-2 ${style().bg}`}>
              <div class="flex items-center gap-2">
                <span class="w-2 h-2 rounded-full shrink-0" style={{ background: style().dot }} />
                <span class={`text-[10px] font-semibold uppercase tracking-wider ${style().text}`}>
                  {style().word}
                </span>
              </div>
              <div class="mt-1 text-sm text-text-primary leading-snug">{v().title}</div>
              <p class="mt-1 text-[11px] text-text-secondary leading-relaxed">{v().detail}</p>
            </div>
          );
        }}
      </Show>

      <Show when={simProgress()}>
        {p => (
          <div class="rounded-lg px-2.5 py-2 bg-white/5">
            <div class="flex items-baseline gap-2">
              <span class="text-[11px] text-text-secondary">{p().label}</span>
              <span class="ml-auto text-[10px] text-text-muted font-mono">
                {Math.round((p().done / Math.max(1, p().total)) * 100)}%
              </span>
            </div>
            <div class="mt-1 h-1 rounded-full bg-white/10 overflow-hidden">
              <span
                class="block h-full bg-accent-blue/70 transition-[width] duration-200"
                style={{ width: `${(p().done / Math.max(1, p().total)) * 100}%` }}
              />
            </div>
            <p class="mt-1 text-[10px] text-text-muted leading-relaxed">
              Showing plain land shares until the rule-aware seasons finish.
            </p>
          </div>
        )}
      </Show>

      <Show when={singleContinent()}>
        <div class="rounded-lg px-2.5 py-2 bg-accent-orange/10 text-[11px] text-text-secondary leading-relaxed">
          {gameName()} draws inside one region by design, so the continent test below has nothing to
          find — of course everything lands in one place. The order tests still mean something.
        </div>
      </Show>

      <div>
        <div class={`${SECTION_LABEL} px-2 pb-1`}>
          Continents · picked / expected
        </div>
        <For each={[...(result()?.rows ?? [])].sort((a, b) => b.observed - a.observed)}>
          {row => continentRow(row)}
        </For>
        <Show when={focused()}>
          <button
            type="button"
            class="mt-1 w-full text-[10px] text-text-muted hover:text-text-primary py-1"
            onClick={() => setFocused(null)}
          >
            Showing {focused()} only — clear
          </button>
        </Show>
        <Show when={result()}>
          {r => (
            <div class="px-2 pt-1.5 text-[10px] text-text-muted leading-relaxed">
              All six together: χ² {r().composition.chi2.toFixed(1)} on {r().composition.df} df,
              p {formatP(r().compositionMonteCarlo)}
              <Show when={r().sample}>
                {s => <> — from {s().runs.toLocaleString('en-US')} simulated seasons</>}
              </Show>
              <Show when={!r().sample && r().composition.lowExpected}>
                {' '}(some continents expect fewer than 5 rounds, so this is the resampled p, not the
                textbook one)
              </Show>
            </div>
          )}
        </Show>

        {/* What the rule is worth: expected shares with and without it. */}
        <Show when={result()?.sample}>
          {s => (
            <div class="px-2 pt-1.5 text-[10px] text-text-muted leading-relaxed">
              The rule moves the target:{' '}
              <For each={CONTINENTS.map((c, i) => ({
                c,
                delta: (s().shares[i] - s().uniformShares[i]) * 100,
              })).filter(d => Math.abs(d.delta) >= 0.4).sort((a, b) => b.delta - a.delta)}>
                {(d, i) => (
                  <>
                    {i() > 0 ? ', ' : ''}
                    <span class="text-text-secondary">{d.c}</span>{' '}
                    {d.delta > 0 ? '+' : '−'}{Math.abs(d.delta).toFixed(1)} pt
                  </>
                )}
              </For>
              {' '}against plain area. Small isolated landmasses gain, because a 5 000 km exclusion
              never removes them.
              <Show when={s().strained > 0}>
                {' '}({s().strained.toLocaleString('en-US')} simulated steps had to settle for the furthest
                point available.)
              </Show>
            </div>
          )}
        </Show>
      </div>

      <Show when={result()}>
        {r => (
          <div>
            <div class={`${SECTION_LABEL} px-2 pb-1`}>The order they came in</div>
            {orderTest(
              'Back-to-back repeats',
              'Consecutive rounds landing on the same continent, against a free shuffle.',
              r().repeats,
              v => v.toFixed(v < 10 ? 1 : 0),
            )}
            {orderTest(
              'Distance between rounds',
              'How far the target jumps from one round to the next, averaged.',
              r().hops,
              formatDistance,
            )}
            <p class="px-2 pt-0.5 text-[10px] text-text-muted leading-relaxed">
              <Show
                when={rulesInScope().length > 0}
                fallback={
                  <>
                    Both come from shuffling the {r().n} rounds that actually happened
                    {r().repeats.trials > 0 ? ` ${r().repeats.trials.toLocaleString('en-US')} times` : ''}, so
                    no argument about where continents end can touch them.
                  </>
                }
              >
                Against a <em>free</em> shuffle — which this draw was never supposed to be. See the
                rule below before reading anything into these two.
              </Show>
            </p>
          </div>
        )}
      </Show>

      {/* ── The draw's own rule: the only thing here that can be an accusation ── */}
      <Show when={result()?.compliance}>
        {c => (
          <div>
            <div class={`${SECTION_LABEL} px-2 pb-1`}>Its own rule</div>
            <div class="px-2 text-[11px] text-text-secondary leading-relaxed">
              A round may not land within{' '}
              <For each={rulesInScope()}>
                {(label, i) => (
                  <>
                    {i() > 0 ? ', or ' : ''}
                    <span class="text-text-primary">{label}</span>
                  </>
                )}
              </For>
              .
            </div>

            <div class={`mt-1.5 mx-2 rounded-lg px-2.5 py-2 ${
              breachRate() > 0.25 ? 'bg-accent-red/10' : c().violations > 0 ? 'bg-white/5' : 'bg-accent-green/10'
            }`}>
              <div class="flex items-baseline gap-2">
                <span class={`text-sm font-mono ${
                  breachRate() > 0.25 ? 'text-accent-red' : c().violations > 0 ? 'text-text-primary' : 'text-accent-green'
                }`}>
                  {c().violations === 0
                    ? 'Always clears it'
                    : `${c().violations} of ${c().checked.toLocaleString('en-US')} come in under`}
                </span>
                <Show when={c().violations > 0}>
                  <span class="text-[11px] text-text-muted">
                    {(breachRate() * 100).toFixed(0)}% of pairs
                  </span>
                </Show>
              </div>
              <div class="mt-0.5 text-[10px] text-text-muted leading-relaxed">
                Shortest hop {formatDistance(c().minKm)}.
                <Show when={c().unknown > 0}>
                  {' '}{c().unknown} pair{c().unknown === 1 ? '' : 's'} couldn't be checked
                  {radiiLoading() ? ' yet — still loading submissions' : ''}.
                </Show>
              </div>
              {/* Don't let a stated-rule mismatch read as an accusation. */}
              <Show when={c().violations > 0 && breachRate() <= 0.25}>
                <p class="mt-1 text-[10px] text-text-muted leading-relaxed">
                  Spread evenly across seasons rather than clustered, which points at the radius
                  being stated loosely — nobody who ignored the rule would still honour it{' '}
                  {((1 - breachRate()) * 100).toFixed(0)}% of the time. Read it as “roughly this
                  far”, not as {c().violations} violations.
                </p>
              </Show>
            </div>

            <Show when={result()?.constrained}>
              {k => (
                <div class="mt-1.5">
                  <div class={`${SECTION_LABEL} px-2 pb-1`}>Anything the rule doesn't explain?</div>
                  <Show
                    when={!k().degenerate}
                    fallback={
                      <p class="px-2 text-[11px] text-text-muted leading-relaxed">
                        The rule leaves too little freedom to resample honestly here — only{' '}
                        {k().sampled} valid orderings could be built, which isn't enough to compare
                        against.
                      </p>
                    }
                  >
                    {orderTest(
                      'Repeats, rule applied',
                      'Now compared only against orderings that also obey the exclusion rule.',
                      k().repeats,
                      v => v.toFixed(v < 10 ? 1 : 0),
                    )}
                    {orderTest(
                      'Hop distance, rule applied',
                      'Same idea: how far the real draw jumps, against draws the rule would have allowed.',
                      k().hops,
                      formatDistance,
                    )}
                    <p class="px-2 pt-0.5 text-[10px] text-text-muted leading-relaxed">
                      Built {k().sampled.toLocaleString('en-US')} orderings under the same rule the real
                      draw ran under. If these two sit within chance, the order is the rule and
                      nothing more.
                      <Show when={k().budget > 0}>
                        {' '}Each one is allowed the same {k().budget} hop
                        {k().budget === 1 ? '' : 's'} under the radius the real draw took, so it is
                        compared against orderings that keep the rule exactly as well as it does.
                      </Show>
                    </p>
                  </Show>
                </div>
              )}
            </Show>
          </div>
        )}
      </Show>

      {/* Three nulls, one question — if they disagree, one of them is lying. */}
      <Show when={threeNulls()}>
        {nulls => (
          <div>
            <div class={`${SECTION_LABEL} px-2 pb-1`}>Do the three nulls agree?</div>
            <For each={[
              {
                statistic: 'Back-to-back repeats',
                observed: `${nulls().free.repeats.observed}`,
                fmt: (v: number) => v.toFixed(1),
                rows: [
                  { label: 'Free shuffle of the real targets', v: nulls().free.repeats },
                  { label: 'Reorderings that keep the rule', v: nulls().constrained.repeats },
                  { label: 'Whole seasons simulated', v: nulls().simulated.repeats },
                ],
              },
              {
                statistic: 'Distance between rounds',
                observed: formatDistance(nulls().free.hops.observed),
                fmt: formatDistance,
                rows: [
                  { label: 'Free shuffle of the real targets', v: nulls().free.hops },
                  { label: 'Reorderings that keep the rule', v: nulls().constrained.hops },
                  { label: 'Whole seasons simulated', v: nulls().simulated.hops },
                ],
              },
            ]}>
              {block => (
                <div class="pb-1">
                  <div class="px-2 pb-0.5 text-[10px] text-text-secondary">
                    {block.statistic}: <span class="text-text-primary">{block.observed}</span> observed
                  </div>
                  <For each={block.rows}>
                    {row => (
                      <div class="px-2 py-0.5 flex items-baseline gap-2">
                        <span class="text-[11px] text-text-muted truncate">{row.label}</span>
                        <span class="ml-auto text-[10px] text-text-primary font-mono shrink-0">
                          {block.fmt(row.v.expected)}
                        </span>
                        <span class="text-[10px] text-text-muted font-mono shrink-0 w-28 text-right">
                          [{block.fmt(row.v.interval[0])}–{block.fmt(row.v.interval[1])}]
                        </span>
                        <span class={`text-[10px] font-mono shrink-0 w-16 text-right ${
                          row.v.p < 0.05 ? 'text-accent-orange' : 'text-text-muted'
                        }`}>
                          {formatP(row.v.p)}
                        </span>
                      </div>
                    )}
                  </For>
                </div>
              )}
            </For>
            <p class="px-2 pt-1 text-[10px] text-text-muted leading-relaxed">
              They answer different questions and are meant to differ. The free shuffle ignores
              the rule, so it expects far more repeats — and far shorter hops — than any
              rule-abiding draw could produce. The other two both apply the rule and should
              broadly agree; the simulated one redraws its targets, so it also carries the
              null's continent mix rather than this draw's. Where they disagree about
              significance, treat the finding as unproven rather than picking the one you like.
            </p>
          </div>
        )}
      </Show>

      <Show when={result()}>
        {r => (
          <div>
            <div class={`${SECTION_LABEL} px-2 pb-1`}>Hemispheres</div>
            <For each={r().hemispheres}>
              {h => (
                <div class="px-2 py-1 flex items-center gap-2">
                  <span class="text-xs text-text-secondary truncate">{h.label}</span>
                  <span class="ml-auto text-xs text-text-primary font-mono shrink-0">{h.observed}</span>
                  <span
                    class="text-[10px] text-text-muted font-mono shrink-0 w-24 text-right"
                    title={`A fair draw lands ${formatInterval(h.nullInterval)} here 98% of the time`}
                  >
                    /{h.expected.toFixed(1)}{' '}
                    <span class="opacity-70">[{formatInterval(h.nullInterval)}]</span>
                  </span>
                  <span class={`text-[10px] font-mono shrink-0 w-16 text-right ${
                    h.p < 0.05 ? 'text-accent-orange' : 'text-text-muted'
                  }`}>
                    p {formatP(h.p)}
                  </span>
                </div>
              )}
            </For>
          </div>
        )}
      </Show>

      <Show when={result()}>
        {r => (
          <div class="px-2 pt-1 text-[10px] text-text-muted leading-relaxed border-t border-white/10">
            <div class="pt-1.5">
              {r().n.toLocaleString('en-US')} rounds audited.
              <Show when={r().excluded.water > 0}>
                {' '}{r().excluded.water} landed in water and can't test a land model.
              </Show>
              <Show when={r().excluded.ongoing > 0}>
                {' '}{r().excluded.ongoing} still running.
              </Show>
              <Show when={r().excluded.unplaced > 0}>
                {' '}{r().excluded.unplaced} couldn't be placed on any continent.
              </Show>
              <Show when={r().coastal > 0}>
                {' '}{r().coastal} sat just off the coast and were claimed by the nearest country.
              </Show>
            </div>
          </div>
        )}
      </Show>
    </div>
  );

  const emptyCopy = () => {
    if (error()) return error();
    if (loading() || !index()) return 'Loading the rounds and the map they’re measured against…';
    if (filteredRounds().length === 0) return 'No rounds in this selection.';
    return 'Nothing to audit yet.';
  };

  return (
    <div class="h-full relative labs-full-view">
      <style>{`.labs-full-view .maplibregl-ctrl-bottom-right { margin-bottom: 16px; margin-right: 8px; }`}</style>

      <Show when={methodOpen()}>
        <Modal isOpen={true} onClose={() => setMethodOpen(false)} title="How this is calculated" size="md">
          <div class="px-4 md:px-6 pb-4 md:pb-6 space-y-3 text-xs text-text-secondary leading-relaxed max-h-[70vh] overflow-y-auto">
            <p>
              I take every finished round of the selected game, drop the ones that landed in water
              (they can't test a land model), and put each remaining target on a continent by
              checking which country polygon it falls inside. Targets that land just off a
              generalised coastline get claimed by the nearest country within 100 km rather than
              thrown away — dropping them would quietly bias the counts.
            </p>
            <p>
              The land areas come from those same polygons, measured on the ellipsoid rather than on
              a Mercator projection. That matters: on the flat map you're looking at, Greenland
              appears the size of Africa. Antarctica is excluded from both the counts and the
              denominator.
            </p>
            <p>
              <span class="text-text-primary">Composition.</span> Pearson's χ² across the six
              continents, plus a two-sided test for each one on its own, Holm-corrected because
              testing six continents at once will otherwise hand you a "finding" roughly one time in
              three.
            </p>
            <p>
              What those get compared against depends on the null you pick, and the default is not
              plain uniform. <span class="text-text-primary">Land + the rule</span> runs 20 000
              synthetic seasons: draw a first target uniformly over real land, then keep drawing
              under the same exclusion radius the real season used — 5 000 km, or a median
              submission distance sampled from the ones the real rounds produced — lapsing as often
              as the real draw lapsed. Every expected count and every p-value on the page then comes
              off those runs.
            </p>
            <p>
              This matters more than it sounds. The rule doesn't just reorder the draw, it changes
              which continents are <em>reachable</em>: after a round in central Europe a 5 000 km
              exclusion removes most of Europe, north Africa and western Asia from the next draw
              while leaving every scrap of Oceania available. Small isolated landmasses are
              systematically easier to reach than a big continent's own interior, so the rule's
              expected shares are not proportional to area — Oceania is owed noticeably more than
              its 6% of land, and judging it against plain area would invent an over-representation
              that is really just the rule. There's no formula for that distribution, which is why
              it's simulated. The land points are drawn uniformly over the same polygons the areas
              are measured from, one polygon at a time weighted by its area, in sin(latitude) so
              nothing bunches toward the poles.
            </p>
            <p>
              <span class="text-text-primary">Order.</span> These shuffle the rounds that actually
              happened and recompute the statistic 20 000 times. Because they only ever compare the
              real targets against reorderings of themselves, they don't care where you think
              Europe ends. Every resample runs from a fixed seed, so the same data always gives you
              the same p-value — open it tomorrow and check.
            </p>
            <p class="text-text-primary">The exclusion rule</p>
            <p>
              World TPG has never drawn freely, and doesn't claim to. A round may not land within an
              exclusion radius of the previous target: a flat 5 000 km in seasons 0–4, and in season
              5 the previous round's <em>median submission distance</em> — so a round everyone
              nearly nailed barely constrains the next one, while a round that had the field 10 000
              km out takes half the planet off the table.
            </p>
            <p>
              That rule produces the "rounds avoid each other" and "targets hop further than chance"
              signals all by itself, so a free shuffle test flagging them is measuring the rule, not
              misconduct. Two things are worth reading instead. First, whether the draw actually
              obeys its rule — that's arithmetic, not statistics, and season 5 needs each round's
              submissions fetched to know its radius. Second, whether anything is left once the rule
              is accounted for: I resample orderings that <em>also</em> satisfy the exclusion, so the
              rule cancels from both sides and only a residual would show up.
            </p>
            <p class="text-text-primary">What a rejection does and doesn't mean</p>
            <p>
              "Uniform over land" is a deliberately naive baseline. Street View coverage isn't
              uniform, recognisable places aren't uniform, and a host picking somewhere interesting
              isn't cheating. A failed test says the draw doesn't match that yardstick — it does not
              say anybody rigged anything. The one line on this page that is genuinely an accusation
              is a breach of the published exclusion rule, and that's why it outranks everything
              else in the verdict.
            </p>
          </div>
        </Modal>
      </Show>

      {/* A whole-world audit opens on the whole world — the default view drops
          you into one continent, which is exactly the wrong first impression.
          World copies are off on purpose: this page is about counting, and a
          tiled map shows Oceania's rounds twice at the zoom it opens at. */}
      <MapComponent
        center={{ lat: 20, lng: 0 }}
        zoom={0.9}
        renderWorldCopies={false}
        showNavigationControl={false}
        showPointOptions={false}
      >
        <For each={tintLayers()}>
          {layer => (
            <GeoJsonAreaLayer
              id={`data-tint-${layer.continent.replace(/\s+/g, '-').toLowerCase()}`}
              data={layer.data}
              color={layer.color}
              fillOpacity={focused() && focused() !== layer.continent ? 0.03 : 0.12}
              lineOpacity={0.25}
              lineWidth={0.5}
            />
          )}
        </For>
        <Show when={orderArcs().length > 0}>
          <BatchedArcLayer id="data-order" arcs={orderArcs()} width={1} opacity={0.28} resolution={24} />
        </Show>
        <Show when={circleGroups().length > 0}>
          <BatchedCircleLayer
            id="data-targets"
            groups={circleGroups()}
            minPixelRadius={3}
            strokeWidth={0}
            onClick={point => {
              const match = /Round (\d+)/.exec(point.description ?? '');
              setSelectedRound(match ? Number(match[1]) : null);
            }}
          />
        </Show>
      </MapComponent>

      <MapDisplayOptions layers={mapLayers} />

      {/* ══ DESKTOP: one right rail ══ */}
      <Show when={!isMobile()}>
        <div class="absolute right-2 top-2 bottom-14 z-20 w-80 max-w-[calc(100vw-1rem)] flex flex-col gap-2 items-end pointer-events-none">
          <div class="w-full shrink-0 pointer-events-auto">
            <Show
              when={!setupCollapsed()}
              fallback={
                <button
                  class={`${PANEL} w-full flex items-center gap-2 px-3 py-2 text-left hover:border-white/25 transition-colors`}
                  onClick={() => setSetupCollapsed(false)}
                  title="Change the game, seasons and what counts as fair"
                >
                  {setupSummary()}
                </button>
              }
            >
              {setupPanel('max-h-[62vh]')}
            </Show>
          </div>

          <div class={`${PANEL} pointer-events-auto w-full min-h-0 flex flex-col`}>
            <div class="flex items-center gap-2 px-3 py-2 border-b border-white/10 shrink-0">
              <span class={SECTION_LABEL}>Verdict</span>
              <Show when={result()}>
                {r => <span class="text-[10px] text-text-muted">{r().n.toLocaleString('en-US')} rounds</span>}
              </Show>
            </div>
            <div
              class="overflow-y-auto flex-1 min-h-0"
              style={{
                'mask-image': 'linear-gradient(to bottom, black calc(100% - 14px), transparent)',
                '-webkit-mask-image': 'linear-gradient(to bottom, black calc(100% - 14px), transparent)',
              }}
            >
              <Show
                when={result()}
                fallback={<div class="px-3 py-4 text-xs text-text-muted">{emptyCopy()}</div>}
              >
                {resultsBody()}
              </Show>
            </div>
          </div>
        </div>

        {/* Bottom strip: the round you clicked on the map */}
        <Show when={selected()}>
          {r => (
            <div class="absolute bottom-6 left-1/2 -translate-x-1/2 z-20 max-w-[calc(100vw-2rem)]">
              <div class={`${PANEL} flex items-center gap-3 px-4 py-2.5 text-sm`}>
                <span
                  class="w-2 h-2 rounded-full shrink-0"
                  style={{ background: CONTINENT_COLORS[r().continent] }}
                />
                <span class="text-text-primary shrink-0">Round {r().number}</span>
                <span class="text-text-muted text-xs truncate">
                  {r().country} · {r().continent}
                  {r().coastal ? ' · just offshore' : ''}
                </span>
                <span class="text-xs text-text-muted font-mono shrink-0">
                  {formatCoordinate(r().lat, r().lng, 4)}
                </span>
                <button
                  class="p-1 rounded text-text-muted hover:text-text-primary shrink-0"
                  title="Close"
                  onClick={() => setSelectedRound(null)}
                >
                  <svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 18L18 6M6 6l12 12" />
                  </svg>
                </button>
              </div>
            </div>
          )}
        </Show>
      </Show>

      {/* ══ MOBILE: setup bar on top, verdict as a bottom sheet ══ */}
      <Show when={isMobile()}>
        <div class="absolute left-2 right-2 top-14 z-20">
          <Show
            when={!setupCollapsed()}
            fallback={
              <button
                class={`${PANEL} w-full flex items-center gap-2 px-3 py-2 text-left`}
                onClick={() => setSetupCollapsed(false)}
              >
                {setupSummary()}
              </button>
            }
          >
            {setupPanel('max-h-[60vh]')}
          </Show>
        </div>

        <div class="absolute inset-x-0 bottom-0 z-20">
          <div class="bg-bg-secondary/95 backdrop-blur-md border-t border-white/10 rounded-t-2xl shadow-2xl">
            <button class="w-full px-4 pt-2 pb-2" onClick={() => setSheetOpen(o => !o)}>
              <div class="mx-auto w-9 h-1 rounded-full bg-white/20 mb-2" />
              <div class="flex items-center gap-2">
                <Show when={verdict()} fallback={<span class={SECTION_LABEL}>Verdict</span>}>
                  {v => (
                    <>
                      <span
                        class="w-2 h-2 rounded-full shrink-0"
                        style={{ background: VERDICT_STYLE[v().verdict].dot }}
                      />
                      <span class={`text-[10px] font-semibold uppercase tracking-wider ${VERDICT_STYLE[v().verdict].text}`}>
                        {VERDICT_STYLE[v().verdict].word}
                      </span>
                      <span class="text-xs text-text-secondary truncate">· {v().title}</span>
                    </>
                  )}
                </Show>
                <svg
                  class={`w-3.5 h-3.5 text-text-muted ml-auto shrink-0 transition-transform ${sheetOpen() ? 'rotate-180' : ''}`}
                  fill="none"
                  stroke="currentColor"
                  viewBox="0 0 24 24"
                >
                  <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M5 15l7-7 7 7" />
                </svg>
              </div>
            </button>
            <Show when={sheetOpen()}>
              <div class="max-h-[52vh] overflow-y-auto">
                <Show
                  when={result()}
                  fallback={<div class="px-3 py-4 text-xs text-text-muted">{emptyCopy()}</div>}
                >
                  {resultsBody()}
                </Show>
              </div>
            </Show>
          </div>
        </div>
      </Show>
    </div>
  );
}

export default DataLab;
