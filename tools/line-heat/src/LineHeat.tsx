/**
 * /analysis/lines — Line Heat (a one-off; unlisted, direct link only).
 *
 * Where is it good to have photos in a lines TPG? A round is scored on your
 * distance to the NEAREST of its lines, so this draws thousands of rounds with
 * the TPG's own generator (the real one, lib/host/generator, in workers) and
 * maps what they add up to (lib/line-heat):
 *
 *   - Line traffic: km of line through each place per round, against the
 *     game's average place. The expected number of lines passing within r of a
 *     spot is exactly 2r × this, so it's the value of a photo there.
 *   - Line within r: the share of rounds with a line within r km.
 *   - Typical gap: the mean distance to the nearest line — what you'd face
 *     with all your photos around that spot.
 *
 * The TPGs: presets rebuilt from public boards (European Lines), every line
 * generator in this browser's host contexts, or a context YAML.
 */
import type * as maplibregl from 'maplibre-gl';
import { createDeferred, createEffect, createMemo, createSignal, For, onSettled, Show } from 'solid-js';
import { Map as MapComponent, useMapContext, type CoordinateStat } from '@tpg-kit/map';
import { BatchedArcLayer } from '@tpg-kit/map';
import { Card, CollapsibleSidebar } from '@tpg-kit/ui';
import { Switch } from '@tpg-kit/ui';
import { usePageTitle } from '@tpg-kit/solid';
import { installedSite } from '@tpg-kit/shell';
import { parseCoordinate } from '@tpg-kit/geo';
import { readKvState } from '@tpg-kit/browser/host';
import { contextFromYaml } from '@tpg-kit/scoring';
import { MEASURE_RULE, TARGET_RULE } from '@tpg-kit/scoring';
import { siteApi } from '@tpg-kit/shell/api';
import { runLineHeat, type HeatRun } from './client';
import { gridEast, gridNorth, WITHIN_KM, type HeatGrid, type HeatSums, type RoundLine } from '@tpg-kit/line-heat';
import { drawAreaMean, gapOf, quantile, readoutAt, trafficOf, withinOf, type HeatMetric } from '@tpg-kit/line-heat';
import { presets, type LineTpg } from '@tpg-kit/line-heat';
import type { Coordinate } from '@tpg-kit/base';
import type { HostConfig } from '@tpg-kit/scoring';
import { HeatGridLayer, RAMP_CSS } from './HeatGridLayer';

const ROUND_CHOICES = [500, 2000, 5000, 20000];
const STORE = 'tpg_lineheat';

interface Prefs {
  tpg?: string;
  rounds?: number;
  metric?: HeatMetric;
  withinK?: number;
  opacity?: number;
}
function loadPrefs(): Prefs {
  try {
    return JSON.parse(localStorage.getItem(STORE) ?? '{}') as Prefs;
  } catch {
    return {};
  }
}
function savePrefs(p: Prefs) {
  try {
    localStorage.setItem(STORE, JSON.stringify(p));
  } catch {
    /* private mode: not remembered */
  }
}

type GroupedTpg = LineTpg & { group: string };
const NO_TPGS: GroupedTpg[] = [];

/** A TPG's real rounds, or why there are none to draw. */
interface RealRounds {
  /** The TPG they are of. */
  tpg: string | null;
  lines: RoundLine[][] | null;
  note: string | null;
}
const NO_REAL: RealRounds = { tpg: null, lines: null, note: null };

/** Every line generator of a host context, as TPGs, with the rounds it drew. */
function tpgsOfContext(ctx: HostConfig, group: string): GroupedTpg[] {
  const gens = ctx.generators?.length ? ctx.generators : [{ id: 'working', name: 'Generator', settings: ctx.generation }];
  const lineGens = gens.filter((g) => g.settings.targetMode === 'line');
  const scoring = `${MEASURE_RULE[ctx.scoring.scorer].text} ${TARGET_RULE.line}`;
  return lineGens.map((g) => {
    const rounds = (ctx.rounds ?? [])
      .filter((r) => r.snapshot.targetMode === 'line' && (lineGens.length === 1 || r.snapshot.generatorId === g.id))
      .map((r) =>
        r.snapshot.targets.flatMap((t) => {
          const a = parseCoordinate(t.input),
            b = parseCoordinate(t.lineEndInput);
          return a && b ? [{ coord: a, lineEnd: b }] : [];
        }),
      )
      .filter((r) => r.length > 0);
    return {
      id: `ctx:${ctx.id}:${g.id}`,
      group,
      name: lineGens.length > 1 ? `${ctx.name} — ${g.name}` : ctx.name,
      source: group === 'Imported' ? 'From a context file' : 'Your host context',
      settings: g.settings,
      lines: g.settings.targetCount,
      scoring: ctx.scoring.scorer === 'furthest' ? `${scoring} Furthest wins here, so the map's "good" is the wrong way round.` : scoring,
      rounds,
    };
  });
}

const fmt = (n: number, digits = 2) => n.toLocaleString(undefined, { maximumFractionDigits: digits });
const pct = (p: number) => (p >= 0.995 ? '100%' : p < 0.001 ? '<0.1%' : `${fmt(p * 100, p < 0.1 ? 1 : 0)}%`);
const everyRounds = (perRound: number) => (perRound <= 0 ? 'never' : perRound >= 1 ? `${fmt(perRound, 1)} per round` : `every ~${fmt(1 / perRound, 0)} rounds`);

/** Reports the cursor's position on the map (hover, or a tap on touch screens). */
function CursorProbe(props: { onMove: (c: Coordinate | null) => void }) {
  const { map, isReady } = useMapContext();
  createEffect(
    () => {
      const m = map();
      return m && isReady() ? m : null;
    },
    (m) => {
      if (!m) return;
      const move = (e: maplibregl.MapMouseEvent) => props.onMove({ lat: e.lngLat.lat, lng: e.lngLat.lng });
      const out = () => props.onMove(null);
      m.on('mousemove', move);
      m.on('click', move);
      m.getCanvas().addEventListener('mouseleave', out);
      return () => {
        m.off('mousemove', move);
        m.off('click', move);
        m.getCanvas().removeEventListener('mouseleave', out);
      };
    },
  );
  return null;
}

export function LineHeat() {
  usePageTitle('Line Heat', installedSite().name);
  const prefs = loadPrefs();

  // ─── TPGs ───
  // The host's contexts in this browser. There's no loading mark: the list has the presets, and the
  // contexts join it when they're read.
  const contextTpgs = createDeferred<GroupedTpg[]>(
    () =>
      readKvState().then(
        (state) => state.configs.flatMap((c) => tpgsOfContext(c, 'Your contexts')),
        () => NO_TPGS, // no host data in this browser
      ),
    { loadingValue: NO_TPGS },
  );
  const [importedTpgs, setImportedTpgs] = createSignal<GroupedTpg[]>([]);
  const [importError, setImportError] = createSignal<string | null>(null);
  const allTpgs = createMemo(() => [...presets().map((t) => ({ ...t, group: 'Rebuilt from a board' })), ...contextTpgs(), ...importedTpgs()]);
  const [tpgId, setTpgId] = createSignal(prefs.tpg ?? 'preset:european-lines');
  const tpg = createMemo(() => allTpgs().find((t) => t.id === tpgId()) ?? allTpgs()[0]);

  async function importYaml(file: File) {
    setImportError(null);
    const ctx = contextFromYaml(await file.text());
    const found = ctx ? tpgsOfContext(ctx, 'Imported') : [];
    if (found.length === 0) {
      setImportError(ctx ? 'That context has no line generator.' : "That file isn't a context export.");
      return;
    }
    setImportedTpgs((list) => [...list.filter((t) => !found.some((f) => f.id === t.id)), ...found]);
    setTpgId(found[0].id);
  }

  // ─── Settings ───
  // A new TPG brings its own line count: the field follows the TPG until it's typed in.
  const [lines, setLines] = createSignal(() => tpg().lines);
  // What's typed in the field. It follows the line count, and keeps a number out of range as typed
  // (the count stays the last good one).
  const [linesText, setLinesText] = createSignal(() => String(lines()));
  const [rounds, setRounds] = createSignal(prefs.rounds ?? 2000);
  const [metric, setMetric] = createSignal<HeatMetric>(prefs.metric ?? 'traffic');
  const [withinK, setWithinK] = createSignal(prefs.withinK ?? 2);
  const [opacity, setOpacity] = createSignal(prefs.opacity ?? 0.45);
  const [showReal, setShowReal] = createSignal(false);
  const [showSample, setShowSample] = createSignal(false);
  // The settings are read as the page is set up (the signals above start from them), so this never
  // saves over what's stored before it's read.
  createEffect((): Prefs => ({ tpg: tpgId(), rounds: rounds(), metric: metric(), withinK: withinK(), opacity: opacity() }), savePrefs);

  // ─── The run ───
  const [grid, setGrid] = createSignal<HeatGrid | null>(null);
  const [sums, setSums] = createSignal<HeatSums | null>(null);
  const [version, setVersion] = createSignal(0);
  const [rate, setRate] = createSignal(0);
  /** Rounds and lines merged so far (the total itself is mutated in place). */
  const [count, setCount] = createSignal({ rounds: 0, lines: 0 });
  const [status, setStatus] = createSignal<'idle' | 'running' | 'done' | 'error'>('idle');
  const [error, setError] = createSignal<string | null>(null);
  const [sample, setSample] = createSignal<RoundLine[]>([]);
  const [fly, setFly] = createSignal<[Coordinate, Coordinate] | null>(null);
  let run: HeatRun | null = null;
  let lastPaint = 0;
  let paintTimer: ReturnType<typeof setTimeout> | undefined;

  function start() {
    run?.cancel();
    clearTimeout(paintTimer);
    const t = tpg();
    if (!t) return;
    const count = Math.max(1, Math.min(100, Math.round(lines())));
    setStatus('running');
    setError(null);
    setSums(null);
    setRate(0);
    setCount({ rounds: 0, lines: 0 });
    run = runLineHeat({ ...t.settings, targetCount: count }, rounds(), {
      onGrid: (g, s) => {
        // The box of the run before: it was set a run ago, so it's what the page shows.
        const last = grid();
        const sameBox = last && last.west === g.west && last.south === g.south && last.cols === g.cols && last.rows === g.rows;
        setGrid(g);
        setSample(s);
        if (!sameBox)
          setFly([
            { lat: g.south + 2, lng: g.west + 2 },
            { lat: gridNorth(g) - 2, lng: gridEast(g) - 2 },
          ]);
      },
      onSums: (total, perSecond) => {
        setRate(perSecond);
        setCount({ rounds: total.rounds, lines: total.lines });
        // The same object every post (the signal takes it once; `version` says it changed inside).
        setSums(() => total);
        // Repaint at most ~3×/s; the last post always lands (onDone).
        const now = performance.now();
        if (now - lastPaint > 330) {
          lastPaint = now;
          setVersion((v) => v + 1);
        } else {
          clearTimeout(paintTimer);
          paintTimer = setTimeout(() => setVersion((v) => v + 1), 340);
        }
      },
      onDone: () => {
        setStatus('done');
        setVersion((v) => v + 1);
      },
      onError: (msg) => {
        setStatus('error');
        setError(msg);
      },
    });
  }
  function stop() {
    run?.cancel();
    run = null;
    if (status() === 'running') setStatus('done');
  }
  onSettled(() => () => run?.cancel());

  // Rerun when the TPG, its line count or the round budget changes (typing settles first).
  createEffect(
    () => [tpg(), lines(), rounds()] as const,
    () => {
      const rerun = setTimeout(start, 350);
      return () => clearTimeout(rerun);
    },
  );

  // ─── What's drawn ───
  const view = createMemo(() => {
    version();
    const g = grid(),
      s = sums();
    if (!g || !s || s.rounds === 0) return null;
    const traffic = trafficOf(g, s);
    const mean = drawAreaMean(g, s, traffic);
    const drawn = (i: number) => s.ends[i] > 0;
    const m = metric();
    if (m === 'traffic') {
      const top = Math.max(1.5, Math.ceil((quantile(traffic, 0.995, drawn) / (mean || 1)) * 4) / 4);
      return {
        g,
        s,
        mean,
        values: traffic,
        toT: (v: number) => (v > 0 ? v / mean / top : NaN),
        legend: ['0×', `${fmt(top)}× average`],
        note: 'Line traffic',
      };
    }
    if (m === 'within') {
      const k = withinK();
      const values = withinOf(g, s, k);
      const top = Math.max(0.01, quantile(values, 0.995, drawn));
      return {
        g,
        s,
        mean,
        values,
        toT: (v: number) => (v > 0 ? v / top : NaN),
        legend: ['0%', pct(top)],
        note: `A line within ${WITHIN_KM[k]} km`,
      };
    }
    const values = gapOf(g, s);
    // Bright is close. The scale ends at the 99th percentile of the places lines are
    // drawn in (a few remote cells don't stretch it); past the worst of them stays clear.
    const lo = quantile(values, 0.005, drawn),
      hi = quantile(values, 0.99, drawn),
      cut = quantile(values, 1, drawn);
    return {
      g,
      s,
      mean,
      values,
      toT: (v: number) => (v <= cut ? 1 - (v - lo) / Math.max(1e-9, hi - lo) : NaN),
      legend: [`${fmt(hi, 0)} km`, `${fmt(lo, 0)} km`],
      note: 'Typical gap to the nearest line',
    };
  });

  const [cursor, setCursor] = createSignal<Coordinate | null>(null);
  const readout = createMemo(() => {
    const v = view(),
      c = cursor();
    return v && c ? readoutAt(v.g, v.s, v.mean, c.lat, c.lng) : null;
  });

  function contextStats(c: Coordinate): CoordinateStat[] {
    const v = view();
    const r = v ? readoutAt(v.g, v.s, v.mean, c.lat, c.lng) : null;
    if (!r) return [];
    return [
      { label: 'Line traffic', value: `${fmt(r.relative)}× average`, tone: r.relative >= 1 ? 'good' : 'warn' },
      { label: 'A line within 1 km', value: everyRounds(r.within1Expected) },
      { label: 'Typical gap', value: `${fmt(r.gapKm, 0)} km` },
    ];
  }

  // ─── Real rounds ───
  // Asked for while the switch is on: a context's rounds are in hand, a preset's are on its board.
  // There's no loading mark (the switch's line stays empty until the answer is there), so the request
  // never waits at a boundary. Switched off, the last answer stays as it was.
  const askedReal = createDeferred<RealRounds>(
    (prev) => {
      const t = tpg();
      if (!showReal() || !t) return prev ?? NO_REAL;
      if (t.rounds) return { tpg: t.id, lines: t.rounds, note: t.rounds.length === 0 ? 'No line rounds played yet.' : null };
      if (!t.boardSlug) return { tpg: t.id, lines: null, note: null };
      const skip = new Set(t.skipRounds ?? []);
      return siteApi()
        .leaderboards.loadSnapshot(t.boardSlug)
        .then((res): RealRounds => {
          if (res.status !== 'ok')
            return {
              tpg: t.id,
              lines: null,
              note:
                res.status === 'denied'
                  ? 'The board is for its Discord server only — sign in as a member to see its rounds.'
                  : res.status === 'notFound'
                    ? 'The board is gone.'
                    : `Couldn't load the board: ${res.message}`,
            };
          return {
            tpg: t.id,
            lines: res.snapshot.rounds
              .filter((r) => r.targetMode === 'line' && !skip.has(r.index))
              .map((r) => r.targets.flatMap((x) => (x.lineEnd ? [{ coord: x.coord, lineEnd: x.lineEnd }] : []))),
            note: null,
          };
        })
        .catch((e): RealRounds => {
          // loadSnapshot answers every failure with a status, so this is a board it couldn't read.
          // Nothing above shows a failure, and an error left in the memo would stop Solid.
          console.warn('[line-heat] the real rounds failed to load:', e);
          return { tpg: t.id, lines: null, note: null };
        });
    },
    { loadingValue: NO_REAL },
  );
  // While the switch is on, another TPG's rounds aren't shown as this one's: its own are on their way.
  const real = createMemo(() => {
    const r = askedReal();
    return !showReal() || r.tpg === tpg()?.id ? r : NO_REAL;
  });
  const realArcs = createMemo(() => (real().lines ?? []).flat().map((l) => ({ start: l.coord, end: l.lineEnd })));
  /** The switch's line: how many rounds and lines, or why there are none. */
  const realSummary = () => {
    const r = real();
    return r.lines ? `${r.lines.length} rounds, ${fmt(realArcs().length, 0)} lines` : (r.note ?? undefined);
  };
  const sampleArcs = createMemo(() => sample().map((l) => ({ start: l.coord, end: l.lineEnd })));

  const progress = () => Math.min(1, count().rounds / rounds());

  return (
    <div class="h-full flex">
      <CollapsibleSidebar storageKey="line-heat">
        <div class="px-4 py-3 space-y-2">
          <Card title="Lines TPG">
            <div class="space-y-2">
              <select
                class="w-full bg-bg-tertiary border border-white/10 rounded-md px-2 py-1.5 text-sm text-text-primary"
                value={tpg()?.id}
                onChange={(e) => setTpgId(e.currentTarget.value)}
              >
                <For each={[...new Set(allTpgs().map((t) => t.group))]}>
                  {(group) => (
                    <optgroup label={group}>
                      <For each={allTpgs().filter((t) => t.group === group)}>{(t) => <option value={t.id}>{t.name}</option>}</For>
                    </optgroup>
                  )}
                </For>
              </select>
              <Show when={tpg()}>
                {(t) => (
                  <div class="space-y-1.5 text-xs">
                    <p class="text-text-muted">{t().source}</p>
                    <p class="text-text-secondary">{t().scoring}</p>
                    <Show when={t().fitted}>
                      {(fitted) => (
                        <details class="text-text-secondary">
                          <summary class="cursor-pointer text-text-muted hover:text-text-secondary">How its lines are drawn (fitted)</summary>
                          <ul class="mt-1 space-y-1 list-disc pl-4">
                            <For each={fitted()}>{(f) => <li>{f}</li>}</For>
                          </ul>
                        </details>
                      )}
                    </Show>
                  </div>
                )}
              </Show>
              <label class="inline-flex items-center gap-1.5 text-xs text-text-muted hover:text-text-secondary cursor-pointer">
                <input
                  type="file"
                  accept=".yaml,.yml"
                  class="hidden"
                  onChange={(e) => {
                    const f = e.currentTarget.files?.[0];
                    if (f) void importYaml(f);
                    e.currentTarget.value = '';
                  }}
                />
                <svg class="w-3.5 h-3.5" viewBox="0 0 20 20" fill="currentColor">
                  <path d="M10 3a1 1 0 0 1 1 1v6.6l2.3-2.3a1 1 0 1 1 1.4 1.4l-4 4a1 1 0 0 1-1.4 0l-4-4a1 1 0 1 1 1.4-1.4L9 10.6V4a1 1 0 0 1 1-1Zm-6 12a1 1 0 0 1 1 1v1h10v-1a1 1 0 1 1 2 0v2a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1v-2a1 1 0 0 1 1-1Z" />
                </svg>
                Open a context YAML…
              </label>
              <Show when={importError()}>
                <p class="text-xs text-accent-orange">{importError()}</p>
              </Show>
            </div>
          </Card>

          <Card title="Simulation">
            <div class="space-y-2.5 text-sm">
              <div class="flex items-center gap-2">
                <label class="text-text-secondary flex-1" for="lh-lines">
                  Lines per round
                </label>
                <input
                  id="lh-lines"
                  type="number"
                  min="1"
                  max="100"
                  class="w-20 bg-bg-tertiary border border-white/10 rounded-md px-2 py-1 text-right text-text-primary"
                  value={linesText()}
                  onInput={(e) => {
                    setLinesText(e.currentTarget.value);
                    const n = Number(e.currentTarget.value);
                    if (n >= 1 && n <= 100) setLines(n);
                  }}
                />
              </div>
              <div class="flex items-center gap-2">
                <span class="text-text-secondary flex-1">Rounds</span>
                <div class="flex rounded-md overflow-hidden border border-white/10">
                  <For each={ROUND_CHOICES}>
                    {(n) => (
                      <button
                        class={`px-2 py-1 text-xs ${rounds() === n ? 'bg-accent-blue text-white' : 'text-text-secondary hover:bg-white/5'}`}
                        onClick={() => setRounds(n)}
                      >
                        {n >= 1000 ? `${n / 1000}k` : n}
                      </button>
                    )}
                  </For>
                </div>
              </div>
              <div class="h-1.5 rounded-full bg-white/10 overflow-hidden">
                <div class="h-full bg-accent-blue transition-[width] duration-300" style={{ width: `${progress() * 100}%` }} />
              </div>
              <div class="flex items-center justify-between text-xs text-text-muted">
                <span>
                  {fmt(count().rounds, 0)} of {fmt(rounds(), 0)} rounds · {fmt(count().lines, 0)} lines
                  <Show when={status() === 'running' && rate() > 0}> · {fmt(rate(), 0)}/s</Show>
                </span>
                <Show
                  when={status() === 'running'}
                  fallback={
                    <button class="text-accent-blue hover:underline" onClick={start}>
                      Run again
                    </button>
                  }
                >
                  <button class="text-accent-blue hover:underline" onClick={stop}>
                    Stop
                  </button>
                </Show>
              </div>
              <Show when={error()}>
                <p class="text-xs text-accent-orange">{error()}</p>
              </Show>
            </div>
          </Card>

          <Card title="Show">
            <div class="space-y-3 text-sm">
              <div class="grid grid-cols-3 rounded-md overflow-hidden border border-white/10 text-xs">
                <For
                  each={
                    [
                      ['traffic', 'Line traffic'],
                      ['within', 'Line within'],
                      ['gap', 'Typical gap'],
                    ] as const
                  }
                >
                  {([id, label]) => (
                    <button
                      class={`px-2 py-1.5 ${metric() === id ? 'bg-accent-blue text-white' : 'text-text-secondary hover:bg-white/5'}`}
                      onClick={() => setMetric(id)}
                    >
                      {label}
                    </button>
                  )}
                </For>
              </div>
              <Show when={metric() === 'within'}>
                <div class="flex flex-wrap gap-1">
                  <For each={[...WITHIN_KM]}>
                    {(km, k) => (
                      <button
                        class={`px-2 py-0.5 rounded-full text-xs border ${withinK() === k() ? 'border-accent-blue text-white bg-accent-blue/20' : 'border-white/10 text-text-secondary hover:bg-white/5'}`}
                        onClick={() => setWithinK(k())}
                      >
                        {km} km
                      </button>
                    )}
                  </For>
                </div>
              </Show>
              <p class="text-xs text-text-muted">
                <Show when={metric() === 'traffic'}>
                  How much line passes through each place per round, against the average place the lines are drawn in. A photo where it's 2× is twice as likely
                  to have a line run past it.
                </Show>
                <Show when={metric() === 'within'}>The share of rounds with a line within {WITHIN_KM[withinK()]} km of each place.</Show>
                <Show when={metric() === 'gap'}>
                  The mean distance to the nearest line: what you'd face with all your photos around that spot. Bright is close.
                </Show>
              </p>
              <div class="flex items-center gap-2">
                <span class="text-text-secondary text-xs w-14">Opacity</span>
                <input
                  type="range"
                  min="10"
                  max="100"
                  value={Math.round(opacity() * 100)}
                  class="flex-1"
                  onInput={(e) => setOpacity(Number(e.currentTarget.value) / 100)}
                />
                <span class="text-xs text-text-muted w-8 text-right">{Math.round(opacity() * 100)}%</span>
              </div>
              <Switch checked={showSample()} onChange={setShowSample} label="One simulated round" />
              <Show when={tpg()?.boardSlug || tpg()?.rounds}>
                <Switch checked={showReal()} onChange={setShowReal} label="The real rounds" description={realSummary()} />
              </Show>
            </div>
          </Card>
        </div>
      </CollapsibleSidebar>

      <div class="flex-1 relative">
        <MapComponent flyToBounds={fly()} flyToMaxZoom={6} contextStats={(c) => contextStats(c)}>
          <Show when={view()}>
            {(v) => <HeatGridLayer id="line-heat" grid={v().g} values={v().values} toT={v().toT} opacity={opacity()} version={version()} />}
          </Show>
          <Show when={showReal() && realArcs().length > 0}>
            <BatchedArcLayer id="line-heat-real" arcs={realArcs()} color="#f97316" width={1} opacity={0.55} resolution={32} />
          </Show>
          <Show when={showSample() && sampleArcs().length > 0}>
            <BatchedArcLayer id="line-heat-sample" arcs={sampleArcs()} color="#f1f5f9" width={1.5} opacity={0.85} resolution={48} />
          </Show>
          <CursorProbe onMove={setCursor} />
        </MapComponent>

        <Show when={view()}>
          {(v) => (
            <div class="absolute left-3 bottom-8 z-10 w-64 rounded-lg bg-bg-secondary/90 backdrop-blur border border-white/10 p-3 text-xs space-y-2 pointer-events-none">
              <div class="text-text-secondary font-medium">{v().note}</div>
              <div class="h-2 rounded-sm" style={{ background: RAMP_CSS }} />
              <div class="flex justify-between text-text-muted">
                <span>{v().legend[0]}</span>
                <span>{v().legend[1]}</span>
              </div>
              <Show
                when={readout()}
                fallback={<div class="text-text-muted">Average place: a line within 1 km {everyRounds(2 * v().mean)}. Hover the map for any spot.</div>}
              >
                {(r) => (
                  <div class="space-y-0.5 text-text-secondary border-t border-white/10 pt-2">
                    <div class="flex justify-between">
                      <span>Line traffic</span>
                      <span class="text-text-primary">{fmt(r().relative)}× average</span>
                    </div>
                    <div class="flex justify-between">
                      <span>A line within 1 km</span>
                      <span class="text-text-primary">{everyRounds(r().within1Expected)}</span>
                    </div>
                    <div class="flex justify-between">
                      <span>Within 10 / 50 km</span>
                      <span class="text-text-primary">
                        {pct(r().within[3])} / {pct(r().within[5])}
                      </span>
                    </div>
                    <div class="flex justify-between">
                      <span>Typical gap</span>
                      <span class="text-text-primary">{fmt(r().gapKm, 0)} km</span>
                    </div>
                  </div>
                )}
              </Show>
            </div>
          )}
        </Show>
      </div>
    </div>
  );
}

export default LineHeat;
