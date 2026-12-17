// Scoring tab — how points work on this board, in plain English, and a sandbox
// to try them. Every word comes from the explanation registry
// (lib/host/scoring-explain), and the sandbox scores with the host tool's own
// engine (lib/leaderboard/sandbox), so neither can drift from real scoring.
//
// Lazy-loaded by Leaderboard.tsx; only shown when the snapshot carries
// `scoring` (the host didn't hide the page, and the board was published after
// it existed).

import type { JSX } from '@solidjs/web';
import { createEffect, createMemo, createSignal, For, onSettled, Show } from 'solid-js';
import type { LeaderboardSnapshot, SnapshotFormatRules, SnapshotRound, SnapshotScoring } from '@tpg-kit/board';
import {
  bearingOf,
  entriesFromRound,
  exampleEntries,
  nextExampleName,
  placeAtDistance,
  sandboxRoundOf,
  scoreSandbox,
  type SandboxEntry,
  type SandboxRow,
} from '@tpg-kit/board';
import {
  branchPhrase,
  EXTRA_RULE,
  explainerFor,
  finePrint,
  fmtKm,
  fmtNum,
  FORMAT_SHORT,
  ordinal,
  roundList,
  sampleContext,
  scoreEquation,
  signed,
  termName,
  termPoints,
  unitToKm,
  valuePhrase,
  VARIABLE_MEANING,
  variablesIn,
  type DistanceUnitInput,
  type EquationToken,
  type ExplainEnv,
  type TermVisual,
} from '@tpg-kit/scoring';
import { geocoderReady as geocoderReadyReadable, loadGeocoder } from '@tpg-kit/geocoder';
import { fromReadable } from '@tpg-kit/solid';
import { normalizeFiveKMeters } from '@tpg-kit/scoring';
import type { Coordinate } from '@tpg-kit/geo';
import type { ReviewTerm, ScoreTerm } from '@tpg-kit/scoring';
import { explainSandboxRow, termColors } from '@tpg-kit/board';
import { kmFromDisplay as kmFromUnit } from '@tpg-kit/base';
import { distanceUnit, getDistanceUnitLabel, kmFromDisplay } from '@tpg-kit/shell/settings';
import { BOARD_SCORING } from '../scoring-options';
import { ScoringSandboxMap, type SandboxPin } from './ScoringSandboxMap';
import { SectionLabel } from './parts';

/** The geocoder's readiness as an accessor: @tpg-kit/geocoder's is a Readable. */
const geocoderReady = fromReadable(geocoderReadyReadable);

const median = (xs: number[]) => {
  if (xs.length === 0) return NaN;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
};

/** A distance as the rules' own words write it ("3.4 km"), in the reader's unit. */
const fmtAway = (km: number) => fmtKm(km, distanceUnit());

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** Scroll a section into view and flash it, so a jump lands visibly. */
function jumpTo(id: string) {
  const el = document.getElementById(id);
  if (!el) return;
  el.scrollIntoView({ behavior: 'smooth', block: 'start' });
  el.classList.remove('lb-sc-flash');
  void el.offsetWidth;
  el.classList.add('lb-sc-flash');
}

/** An equation token that is a rule, or null for an operator or a bracket. */
const termToken = (t: EquationToken) => (t.kind === 'term' ? t : null);
/** An operator's or a bracket's text ('' for a rule). */
const tokenText = (t: EquationToken) => (t.kind === 'term' ? '' : t.text);

/** A rule set and the rounds it scored. */
interface RuleVersion {
  key: string;
  label: string;
  rules: SnapshotScoring;
}

export function ScoringTab(props: { snapshot: LeaderboardSnapshot }) {
  const block = () => props.snapshot.scoring!;
  const format = (): SnapshotFormatRules => block().format;

  const versions = createMemo<RuleVersion[]>(() => [
    { key: 'current', label: 'Current rules', rules: block().current },
    ...(block().earlier ?? []).map((e, i) => ({ key: `earlier-${i}`, label: roundList(e.rounds), rules: e.rules })),
  ]);
  const [versionKey, setVersionKey] = createSignal('current');
  const shown = createMemo(() => versions().find(v => v.key === versionKey()) ?? versions()[0]);
  const rulesOfRound = (index: number): SnapshotScoring =>
    block().earlier?.find(e => e.rounds.includes(index))?.rules ?? block().current;

  // Real numbers from this board for the charts' starting points: its typical
  // field size and its median submission distance.
  const env = createMemo<ExplainEnv>(() => {
    const rules = shown().rules;
    const sizes = props.snapshot.rounds.map(r => r.rows.length).filter(n => n > 1);
    const dists = props.snapshot.rounds.flatMap(r => r.rows.map(row => row.distanceKm)).filter(Number.isFinite);
    const typical = median(dists);
    return {
      furthest: rules.scorer === 'furthest',
      lowerWins: rules.lowerWins,
      fieldSize: Math.max(2, median(sizes) || 6),
      exampleKm: Number.isFinite(typical) && typical > 0 ? typical : 500,
      unit: distanceUnit(),
    };
  });

  const terms = () => shown().rules.formula.terms;
  const colors = createMemo(() => termColors(terms()));
  const equation = createMemo(() => scoreEquation(terms()));
  const fiveKMeters = () => normalizeFiveKMeters(props.snapshot.fiveKMeters) ?? 100;

  return (
    <div class="space-y-4 lb-reveal" style={{ '--lb-delay': '140ms' }}>
      {/* ── The round score, as the rules that make it ── */}
      <section class="lb-panel lb-sc-hero">
        <div class="flex items-center justify-between gap-3">
          <SectionLabel>How points work</SectionLabel>
          <button class="lb-link" onClick={() => jumpTo('sc-sandbox')}>Try it ↓</button>
        </div>
        <div class="lb-sc-eq">
          <span class="lb-sc-eq-lead">Round score</span>
          <span class="lb-sc-eq-op">=</span>
          {/* The tokens are worked out anew whenever the board is (a post that lands on a live board): a
              token is kept by its place in the line. */}
          <For each={equation()} keyed={false}>
            {tok => (
              <Show when={termToken(tok())} fallback={<span class="lb-sc-eq-op">{tokenText(tok())}</span>}>
                {t => (
                  <button class="lb-sc-eq-term" onClick={() => jumpTo(`sc-rule-${t().index}`)} title="Jump to this rule">
                    <i class="lb-sc-dot" style={{ background: colors()[t().index] }} />
                    {termName(terms()[t().index])}
                    <Show when={explainerFor(terms()[t().index]).byHand}>
                      <span class="lb-sc-eq-hand" title="Given by the host, by hand"><HandIcon /></span>
                    </Show>
                  </button>
                )}
              </Show>
            )}
          </For>
        </div>
        <p class="lb-sc-season">{FORMAT_SHORT[format().mode](format(), shown().rules.lowerWins)}.</p>
      </section>

      {/* ── Rules changed mid-season ── */}
      <Show when={versions().length > 1}>
        <div class="lb-panel lb-sc-versions">
          <span class="text-[13px] text-text-secondary">
            {(block().earlier ?? []).map(e => roundList(e.rounds)).join(' and ')}{' '}
            {(block().earlier ?? []).reduce((n, e) => n + e.rounds.length, 0) === 1 ? 'was' : 'were'} scored with different rules.
          </span>
          <div class="flex flex-wrap gap-1.5">
            <For each={versions()}>
              {v => (
                <button class={['lb-seg', { 'lb-seg-on': v.key === versionKey() }]} onClick={() => setVersionKey(v.key)}>
                  {v.label}
                </button>
              )}
            </For>
          </div>
        </div>
      </Show>

      {/* ── Every rule, in order ── */}
      <div class="lb-sc-rules">
        <For keyed={false} each={terms()}>
          {(term, i) => <RuleCard term={term()} index={i} color={colors()[i]} env={env()} />}
        </For>
      </div>

      {/* ── The fine print: one-liners, details on demand ── */}
      <FinePrint snapshot={props.snapshot} rules={shown().rules} format={format()} fiveKMeters={fiveKMeters()} />

      {/* ── Try it ── */}
      <Sandbox
        snapshot={props.snapshot}
        format={format()}
        shownRules={shown().rules}
        shownLabel={shown().key === 'current' ? null : shown().label}
        rulesOfRound={rulesOfRound}
        env={env()}
      />
    </div>
  );
}

// ─── Rule cards ──────────────────────────────────────────────

/** Pictures with their own live readout — a static worked example would only repeat them. */
const LIVE_PICTURES: ReadonlySet<TermVisual> = new Set(['distanceCurve', 'placeLadder', 'expression']);

function RuleCard(props: { term: ScoreTerm; index: number; color: string; env: ExplainEnv }) {
  const ex = () => explainerFor(props.term);
  const example = () => (LIVE_PICTURES.has(ex().visual) ? null : ex().example(props.term, props.env));
  return (
    <article id={`sc-rule-${props.index}`} class="lb-panel lb-sc-rule">
      <header class="flex items-center gap-2.5">
        <span class="lb-sc-dot" style={{ background: props.color }} />
        <h3 class="lb-sc-rule-title">{termName(props.term)}</h3>
        <Show when={ex().badge(props.term)}>{b => <span class="lb-sc-badge">{b()}</span>}</Show>
      </header>
      <Show when={ex().byHand}>
        <span class="lb-sc-host"><HandIcon />Given by the host, by hand</span>
      </Show>
      <p class="lb-sc-text">{ex().rule(props.term, props.env)}</p>
      <TermPicture visual={ex().visual} term={props.term} env={props.env} color={props.color} />
      <Show when={props.term.note?.trim()}>
        {note => (
          <blockquote class="lb-sc-note">
            <span class="lb-label">The host says</span>
            <p>{note()}</p>
          </blockquote>
        )}
      </Show>
      <Show when={example()}>{e => <div class="lb-sc-example">Example: {e()}</div>}</Show>
    </article>
  );
}

function HandIcon() {
  return (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <path d="M18 11V6a2 2 0 0 0-4 0v5" /><path d="M14 10V4a2 2 0 0 0-4 0v6" /><path d="M10 10.5V6a2 2 0 0 0-4 0v8" />
      <path d="M18 8a2 2 0 1 1 4 0v6a8 8 0 0 1-8 8h-2c-2.8 0-4.5-.86-5.99-2.34l-3.6-3.6a2 2 0 0 1 2.83-2.82L7 15" />
    </svg>
  );
}

/** Each visual the registry can ask for. A Record, so a new kind of picture won't compile until it's drawn here. */
const PICTURES: Record<TermVisual, (p: { term: ScoreTerm; env: ExplainEnv; color: string }) => JSX.Element> = {
  distanceCurve: p => <DistanceCurve {...p} />,
  placeLadder: p => <PlaceLadder {...p} />,
  cascade: p => <Cascade term={p.term} />,
  expression: p => <Expression {...p} />,
  flat: () => null,
  byHand: () => null,
  none: () => null,
};

function TermPicture(props: { visual: TermVisual; term: ScoreTerm; env: ExplainEnv; color: string }) {
  return <>{PICTURES[props.visual](props)}</>;
}

/** The live line under an interactive picture. */
function Readout(props: { color: string; children: JSX.Element }) {
  return (
    <div class="lb-sc-readout" aria-live="polite">
      <i class="lb-sc-dot" style={{ background: props.color }} />
      <span>{props.children}</span>
    </div>
  );
}

/**
 * Points against distance — the real evaluator, sampled. Scrub it: hover or
 * drag along the chart (or use the arrow keys) and the readout follows.
 */
function CurveChart(props: {
  fn: (km: number) => number;
  xMax: number;
  color: string;
  value: number;
  onValue: (km: number) => void;
  label: string;
}) {
  const W = 460, H = 150, L = 44, R = 448, T = 16, B = 122;
  const samples = createMemo(() => Array.from({ length: 97 }, (_, i) => {
    const x = (i / 96) * props.xMax;
    return [x, props.fn(x)] as [number, number];
  }));
  const yMin = () => Math.min(0, ...samples().map(s => s[1]));
  const yMax = () => Math.max(1, ...samples().map(s => s[1]));
  const sx = (x: number) => L + (x / props.xMax) * (R - L);
  const sy = (y: number) => B - ((y - yMin()) / (yMax() - yMin())) * (B - T);
  const path = () => samples().map(([x, y], i) => `${i ? 'L' : 'M'}${sx(x).toFixed(1)} ${sy(y).toFixed(1)}`).join(' ');
  const area = () => `${path()} L${sx(props.xMax).toFixed(1)} ${sy(0).toFixed(1)} L${sx(0).toFixed(1)} ${sy(0).toFixed(1)} Z`;
  const vx = () => sx(clamp(props.value, 0, props.xMax));
  const vy = () => sy(props.fn(clamp(props.value, 0, props.xMax)));

  let svg: SVGSVGElement | undefined;
  const scrub = (e: PointerEvent) => {
    if (!svg) return;
    const rect = svg.getBoundingClientRect();
    const px = ((e.clientX - rect.left) / rect.width) * W;
    props.onValue(clamp(((px - L) / (R - L)) * props.xMax, 0, props.xMax));
  };
  const onKey = (e: KeyboardEvent) => {
    const step = props.xMax / 100;
    const next = e.key === 'ArrowRight' ? props.value + step
      : e.key === 'ArrowLeft' ? props.value - step
        : e.key === 'Home' ? 0
          : e.key === 'End' ? props.xMax : null;
    if (next == null) return;
    e.preventDefault();
    props.onValue(clamp(next, 0, props.xMax));
  };

  return (
    <svg
      ref={svg}
      viewBox={`0 0 ${W} ${H}`}
      class="lb-sc-chart"
      role="slider"
      tabindex="0"
      aria-label={props.label}
      aria-valuemin={0}
      aria-valuemax={Math.round(props.xMax)}
      aria-valuenow={Math.round(props.value)}
      aria-valuetext={`${fmtAway(props.value)} away`}
      onPointerDown={e => { (e.currentTarget as Element).setPointerCapture(e.pointerId); scrub(e); }}
      onPointerMove={e => { if (e.pointerType === 'mouse' || e.buttons) scrub(e); }}
      onKeyDown={onKey}
    >
      <line x1={L} y1={sy(0)} x2={R} y2={sy(0)} stroke="rgba(255,255,255,.15)" />
      <line x1={L} y1={T} x2={L} y2={B} stroke="rgba(255,255,255,.15)" />
      <path d={area()} fill={props.color} fill-opacity="0.1" />
      <path d={path()} stroke={props.color} stroke-width="2.5" fill="none" />
      <line x1={vx()} y1={T - 4} x2={vx()} y2={B} stroke="rgba(255,255,255,.28)" stroke-dasharray="3 3" />
      <circle cx={vx()} cy={vy()} r="5.5" fill="#0b0b14" stroke={props.color} stroke-width="2.5" />
      <text x={L} y={H - 6} fill="#94a3b8" font-size="10" font-family="ui-monospace,monospace">{`0 ${getDistanceUnitLabel()}`}</text>
      <text x={(L + R) / 2} y={H - 6} fill="#94a3b8" font-size="10" font-family="ui-monospace,monospace" text-anchor="middle">{fmtAway(props.xMax / 2)}</text>
      <text x={R} y={H - 6} fill="#94a3b8" font-size="10" font-family="ui-monospace,monospace" text-anchor="end">{fmtAway(props.xMax)}</text>
      <text x={L - 5} y={T + 4} fill="#94a3b8" font-size="10" font-family="ui-monospace,monospace" text-anchor="end">{fmtNum(yMax())}</text>
      <text x={L - 5} y={sy(0) + 3} fill="#94a3b8" font-size="10" font-family="ui-monospace,monospace" text-anchor="end">0</text>
    </svg>
  );
}

function DistanceCurve(props: { term: ScoreTerm; env: ExplainEnv; color: string }) {
  const xMax = () => (props.term.kind === 'distance' && props.term.zeroKm > 0 ? props.term.zeroKm : 20000);
  const fn = (km: number) => termPoints(props.term, sampleContext(km, 1, 1, props.env));
  // The readout opens at the board's typical distance and follows it (a post that lands on a live board
  // can move it) until the visitor moves the readout: from then on it stays where they put it. `picked`
  // is null until then.
  const [picked, setPicked] = createSignal<number | null>(null);
  const km = () => picked() ?? clamp(props.env.exampleKm, 0, xMax());
  return (
    <div class="space-y-1.5">
      <CurveChart fn={fn} xMax={xMax()} color={props.color} value={km()} onValue={setPicked} label="Distance from the target — drag along the chart" />
      <Readout color={props.color}>
        {fmtAway(km())} away → <b>{fmtNum(fn(km()))}</b> points
        <span class="lb-sc-readout-hint"> · drag along the chart</span>
      </Readout>
    </div>
  );
}

/** The place ladder's round: how many submissions, and the place picked. */
interface Ladder {
  n: number;
  place: number;
}

function PlaceLadder(props: { term: ScoreTerm; env: ExplainEnv; color: string }) {
  // The ladder opens on a round of the board's typical size and follows it (a post that lands on a live
  // board can change it) until the visitor moves the ladder, its size or its place: from then on both
  // stay as they left them. `mine` is null until then.
  const typical = (): Ladder => {
    const size = props.env.fieldSize;
    return { n: clamp(size, 2, 40), place: clamp(Math.round(size * 0.6), 1, 40) };
  };
  const [mine, setMine] = createSignal<Ladder | null>(null);
  const move = (change: (was: Ladder) => Partial<Ladder>) =>
    setMine((was) => {
      const from = was ?? typical();
      return { ...from, ...change(from) };
    });
  const n = () => (mine() ?? typical()).n;
  const place = () => (mine() ?? typical()).place;
  const at = () => Math.min(place(), n());
  const values = createMemo(() => Array.from({ length: n() }, (_, i) => termPoints(props.term, sampleContext(0, i + 1, n(), props.env))));
  const top = () => Math.max(1, ...values());
  const labelled = (i: number) => i === 0 || i === n() - 1 || i + 1 === at() || (n() <= 8);
  return (
    <div class="space-y-2">
      <div class="lb-sc-ladder" role="group" aria-label={`Points for each place in a round of ${n()}`}>
        <For each={values()}>
          {(v, i) => (
            <button
              class={['lb-sc-rung', { 'lb-sc-rung-on': i() + 1 === at() }]}
              aria-label={`${ordinal(i() + 1)} place: ${fmtNum(v)} points`}
              onPointerEnter={e => { if (e.pointerType === 'mouse') move(() => ({ place: i() + 1 })); }}
              onClick={() => move(() => ({ place: i() + 1 }))}
            >
              <span style={{ height: `${Math.max(3, (v / top()) * 100)}%`, background: props.color }} />
            </button>
          )}
        </For>
      </div>
      <div class="lb-sc-ladder-labels">
        <For each={values()}>{(_, i) => <span>{labelled(i()) ? ordinal(i() + 1) : ''}</span>}</For>
      </div>
      <div class="flex flex-wrap items-center justify-between gap-2">
        <Readout color={props.color}>
          {ordinal(at())} of {n()} → <b>{fmtNum(values()[at() - 1] ?? 0)}</b> points
        </Readout>
        <div class="lb-sc-stepper" role="group" aria-label="Submissions in the round">
          <span>Round of</span>
          <button aria-label="Fewer submissions" disabled={n() <= 2} onClick={() => move(l => ({ n: Math.max(2, l.n - 1) }))}>−</button>
          <b>{n()}</b>
          <button aria-label="More submissions" disabled={n() >= 40} onClick={() => move(l => ({ n: Math.min(40, l.n + 1) }))}>+</button>
        </div>
      </div>
    </div>
  );
}

function Cascade(props: { term: ScoreTerm }) {
  const term = () => (props.term.kind === 'when' ? props.term : null);
  return (
    <Show when={term() && term()!.branches.length > 1 && term()}>
      {t => (
        <div class="lb-sc-cascade">
          <For each={t().branches}>
            {(b, i) => (
              <>
                <Show when={i() > 0}><div class="lb-sc-or">otherwise</div></Show>
                <div class="lb-sc-cas-row">
                  <span>{capitalize(branchPhrase(b, distanceUnit()))}</span>
                  <span class="lb-sc-cas-pts">{valuePhrase(b.value)}</span>
                </div>
              </>
            )}
          </For>
          <div class="lb-sc-or">{t().otherwise === 0 ? 'otherwise nothing' : `otherwise ${valuePhrase(t().otherwise)}`}</div>
        </div>
      )}
    </Show>
  );
}

const capitalize = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

function Expression(props: { term: ScoreTerm; env: ExplainEnv; color: string }) {
  const expr = () => (props.term.kind === 'custom' ? props.term.expr : '');
  const vars = () => variablesIn(expr());
  const chartable = () => vars().every(v => v === 'distance') && vars().length > 0;
  const fn = (km: number) => termPoints(props.term, sampleContext(km, 1, 1, props.env));
  // As the distance curve's: the board's typical distance, until the visitor scrubs the chart.
  const [picked, setPicked] = createSignal<number | null>(null);
  const km = () => picked() ?? clamp(props.env.exampleKm, 0, 20000);
  return (
    <div class="space-y-2">
      <code class="lb-sc-code">{expr()}</code>
      <Show when={vars().length > 0}>
        <ul class="lb-sc-glossary">
          <For each={vars()}>{v => <li><b>{v}</b> is {VARIABLE_MEANING[v]}</li>}</For>
        </ul>
      </Show>
      <Show when={chartable()}>
        <CurveChart fn={fn} xMax={20000} color={props.color} value={km()} onValue={setPicked} label="Distance from the target — drag along the chart" />
        <Readout color={props.color}>{fmtAway(km())} away → <b>{fmtNum(fn(km()))}</b> points</Readout>
      </Show>
    </div>
  );
}

// ─── Fine print ──────────────────────────────────────────────

function FinePrint(props: { snapshot: LeaderboardSnapshot; rules: SnapshotScoring; format: SnapshotFormatRules; fiveKMeters: number }) {
  const items = createMemo(() => {
    const r = props.rules;
    const rounds = props.snapshot.rounds;
    return finePrint({
      scorer: r.scorer,
      ties: r.ties,
      teamMode: r.teamMode,
      lowerWins: r.lowerWins,
      format: props.format,
      targetModes: [...new Set(rounds.map(x => x.targetMode))],
      multiTarget: rounds.some(x => x.targets.length > 1),
      manualOut: rounds.some(x => x.manualEliminated?.length),
      fiveKMeters: props.fiveKMeters,
      unit: distanceUnit(),
    });
  });
  const [open, setOpen] = createSignal<ReadonlySet<string>>(new Set());
  const toggle = (key: string) => setOpen(s => {
    const next = new Set(s);
    if (next.has(key)) next.delete(key);
    else next.add(key);
    return next;
  });
  return (
    <section class="lb-panel lb-sc-fineprint">
      <SectionLabel>The fine print</SectionLabel>
      <div class="lb-sc-fine">
        {/* The items are worked out anew for every version of the rules: an item is kept by its key, as its open state is. */}
        <For each={items()} keyed={it => it.key}>
          {it => (
            <div class={['lb-sc-fine-item', { 'lb-sc-fine-open': open().has(it().key) }]}>
              <button class="lb-sc-fine-row" aria-expanded={open().has(it().key) ? 'true' : 'false'} onClick={() => toggle(it().key)}>
                <span>{it().short}</span>
                <svg class={['lb-caret', { 'lb-caret-open': open().has(it().key) }]} width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 9l6 6 6-6" /></svg>
              </button>
              <Show when={open().has(it().key)}>
                <p class="lb-sc-fine-text">{it().text}</p>
              </Show>
            </div>
          )}
        </For>
      </div>
    </section>
  );
}

// ─── Sandbox ─────────────────────────────────────────────────

type Seed = 'example' | number;

/** A distance someone typed, in km: in the unit they wrote, else in the one the page shows. */
function parseKm(text: string): number | null {
  const m = text.trim().toLowerCase().replace(/,/g, '').match(/^(\d*\.?\d+)\s*(km|m|mi|ft|smoots?)?$/);
  if (!m) return null;
  const n = Number(m[1]);
  const unit = m[2] as DistanceUnitInput | 'smoot' | 'smoots' | undefined;
  const km = !unit ? kmFromDisplay(n) : unit === 'smoot' || unit === 'smoots' ? kmFromUnit(n, { unit: 'smoots' }) : unitToKm(n, unit);
  return Number.isFinite(km) && km >= 0 && km <= 20037 ? km : null;
}

function pinColor(row: SandboxRow): string {
  if (row.out) return '#ef4444';
  return row.rank === 1 ? '#fbbf24' : row.rank === 2 ? '#e2e8f0' : row.rank === 3 ? '#cd7f32' : '#38bdf8';
}

function Sandbox(props: {
  snapshot: LeaderboardSnapshot;
  format: SnapshotFormatRules;
  shownRules: SnapshotScoring;
  shownLabel: string | null;
  rulesOfRound: (index: number) => SnapshotScoring;
  env: ExplainEnv;
}) {
  const rounds = () => props.snapshot.rounds;
  const latest = () => rounds()[rounds().length - 1];
  const [seed, setSeed] = createSignal<Seed>('example');
  const roundOf = (s: Seed): SnapshotRound => (s === 'example' ? latest() : rounds().find(r => r.index === s) ?? latest());
  const seedRound = (): SnapshotRound => roundOf(seed());
  const round = createMemo(() => sandboxRoundOf(seedRound()));
  const rules = createMemo(() => {
    const s = seed();
    return s === 'example' ? props.shownRules : props.rulesOfRound(s);
  });
  const differentRules = () => seed() !== 'example' && rules() !== props.shownRules;

  const [entries, setEntries] = createSignal<SandboxEntry[]>([]);
  const [fitKey, setFitKey] = createSignal(0);
  const [open, setOpen] = createSignal<ReadonlySet<string>>(new Set());
  let added = 0;
  // The sandbox is seeded as the tab opens, when another start is picked and on Reset: each time from
  // the start in hand, as the board stands then. A board that changes later leaves the entries alone.
  // A round it can't start from (a board published with a round that has no target) starts it empty:
  // the seeding runs once, outside anything a new board would run again, so it catches its own failure.
  function reseed(from: Seed) {
    const source = roundOf(from);
    let seeded: SandboxEntry[] = [];
    try {
      seeded = from === 'example' ? exampleEntries(sandboxRoundOf(source)) : entriesFromRound(source);
    } catch (e) {
      console.warn("[boards] the sandbox couldn't start from this round:", e);
    }
    setEntries(seeded);
    setOpen(new Set<string>());
    setFitKey(k => k + 1);
  }
  onSettled(() => {
    reseed('example');
  });
  function startFrom(next: Seed) {
    if (next === seed()) return;
    setSeed(next);
    reseed(next);
  }

  // A formula that asks "on land?" re-scores as the coastline it needs comes
  // in (isPointOnLand loads it and is reactive); the Delusional source needs
  // the country map instead.
  createEffect(
    () => JSON.stringify(rules().formula).includes('isLand'),
    asksForLand => {
      if (asksForLand) void loadGeocoder();
    },
  );

  const result = createMemo(() => {
    geocoderReady();
    return scoreSandbox(rules(), props.format, round(), entries(), BOARD_SCORING);
  });
  const handTerms = createMemo(() =>
    rules().formula.terms.filter((t): t is ReviewTerm => t.kind === 'review' && explainerFor(t).byHand));
  const gauntlet = () => props.format.mode === 'gauntlet';
  const scale = createMemo(() => Math.max(1, ...result().rows.map(r => r.breakdown.reduce((s, b) => s + Math.max(0, b.points), 0))));
  const entryOf = (id: string) => entries().find(e => e.id === id);

  const update = (id: string, patch: Partial<SandboxEntry>) =>
    setEntries(list => list.map(e => (e.id === id ? { ...e, ...patch } : e)));
  function setMark(id: string, termId: string, value: number | null) {
    const e = entryOf(id);
    if (!e) return;
    const marks = { ...e.marks };
    if (value == null) delete marks[termId];
    else marks[termId] = value;
    update(id, { marks });
  }
  function setDistance(id: string, input: HTMLInputElement, current: number) {
    const km = parseKm(input.value);
    const e = entryOf(id);
    if (km == null || !e) { input.value = fmtAway(current); return; }
    update(id, { coord: placeAtDistance(round(), km, bearingOf(round(), e.coord)) });
  }
  function addAt(coord: Coordinate) {
    added++;
    setEntries(list => [...list, { id: `n${added}`, name: nextExampleName(list.map(e => e.name)), coord, marks: {} }]);
  }
  function addDefault() {
    addAt(placeAtDistance(round(), 500, (entries().length * 47 + 15) % 360));
  }
  const remove = (id: string) => setEntries(list => list.filter(e => e.id !== id));
  const toggle = (id: string) => setOpen(s => {
    const next = new Set(s);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    return next;
  });

  const [showMap, setShowMap] = createSignal(typeof window !== 'undefined' && window.innerWidth >= 900);
  const pins = createMemo<SandboxPin[]>(() => {
    const byId = new Map(result().rows.map(r => [r.id, r]));
    return entries().map(e => {
      const row = byId.get(e.id);
      return { id: e.id, name: e.name, coord: e.coord, color: row ? pinColor(row) : '#38bdf8' };
    });
  });

  const outNames = () => result().rows.filter(r => r.out).map(r => r.name);
  const columns = () => 5 + handTerms().length + (gauntlet() ? 1 : 0);
  const colors = createMemo(() => termColors(rules().formula.terms));

  // The same rule-by-rule explanation as every breakdown on the board — only
  // the rules that gave this submission points.
  const whyLines = (row: SandboxRow) =>
    explainSandboxRow(rules(), row, result().fieldSize, entryOf(row.id)?.marks ?? {}, props.env, colors())
      .filter(l => l.points !== 0);

  return (
    <section id="sc-sandbox" class="lb-panel p-4 md:p-5 space-y-4">
      <div class="flex flex-wrap items-end justify-between gap-3">
        <div class="space-y-1 max-w-2xl">
          <SectionLabel>Try it</SectionLabel>
          <h2 class="lb-display text-2xl md:text-3xl font-bold text-text-primary">Score a round of example submissions</h2>
          <p class="text-[13px] text-text-secondary leading-relaxed">
            <Show
              when={seed() !== 'example'}
              fallback={<>Change a distance, drag a pin or tick a host bonus, and the places and points update. It's the same scoring the host's tool runs{props.shownLabel ? `, with the rules for ${props.shownLabel.toLowerCase()}` : ''}.</>}
            >
              These are round {String(seed())}'s real submissions, with the bonuses the host gave. Change anything to see what would have happened.
            </Show>
          </p>
          <Show when={differentRules()}>
            <p class="text-[12px] text-amber-300/90">Round {String(seed())} was scored with different rules, so the sandbox uses those.</p>
          </Show>
        </div>
        <div class="flex flex-wrap items-center gap-2">
          <label class="lb-sc-seed">
            <span class="sr-only">Start from</span>
            <select
              class="lb-sc-select"
              value={String(seed())}
              onChange={e => { const v = e.currentTarget.value; startFrom(v === 'example' ? 'example' : Number(v)); }}
            >
              <option value="example">Example submissions</option>
              <For each={[...rounds()].reverse()}>
                {r => <option value={String(r.index)}>Round {r.index}{r.name ? ` — ${r.name}` : ''}</option>}
              </For>
            </select>
          </label>
          <button class="lb-analyse" onClick={() => reseed(seed())}>Reset</button>
          <button class="lb-analyse" onClick={() => setShowMap(v => !v)}>{showMap() ? 'Hide map' : 'Show map'}</button>
        </div>
      </div>

      <Show when={showMap()}>
        <div class="lb-sc-map">
          <ScoringSandboxMap
            round={round()}
            pins={pins()}
            fitKey={fitKey()}
            onMove={(id, coord) => update(id, { coord })}
            onAdd={addAt}
          />
          <div class="lb-sc-map-hint">Click the map to add a submission · drag a pin to move it</div>
        </div>
      </Show>

      <div class="lb-sc-tablebox">
        <table class="lb-sc-table">
          <thead>
            <tr>
              <th class="w-10">Place</th>
              <th>Player</th>
              <th>Distance</th>
              <For each={handTerms()}>{t => <th title={explainerFor(t).rule(t, props.env)}>{termName(t)}</th>}</For>
              <Show when={gauntlet()}><th title={EXTRA_RULE.immunity}>Immune</th></Show>
              <th class="lb-sc-th-bar">Where the points come from</th>
              <th class="text-right">Points</th>
            </tr>
          </thead>
          <tbody>
            <For each={result().rows}>
              {row => {
                const entry = () => entryOf(row.id);
                return (
                  <>
                    <tr class={{ 'lb-sc-row-out': row.out, 'lb-sc-row-open': open().has(row.id) }}>
                      <td class={['lb-sc-place', { [`lb-rank-${row.rank}`]: row.rank <= 3 }]}>{row.rank}</td>
                      <td class="lb-sc-td-player">
                        <div class="flex items-center gap-1.5 min-w-0">
                          <button class="lb-sc-why" aria-expanded={open().has(row.id) ? 'true' : 'false'} aria-label={`Why ${row.name} got ${fmtNum(row.points)}`} title="Where these points come from" onClick={() => toggle(row.id)}>
                            <svg class={['lb-caret', { 'lb-caret-open': open().has(row.id) }]} width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 9l6 6 6-6" /></svg>
                          </button>
                          <input
                            class="lb-sc-input lb-sc-name"
                            value={row.name}
                            aria-label="Player name"
                            onChange={e => update(row.id, { name: e.currentTarget.value.trim() || row.name })}
                          />
                          <Show when={row.out}><span class="lb-tag lb-tag-out">out</span></Show>
                        </div>
                      </td>
                      <td class="lb-sc-td-dist">
                        <input
                          class="lb-sc-input lb-sc-dist"
                          value={fmtAway(row.distanceKm)}
                          aria-label={`Distance for ${row.name}`}
                          onChange={e => setDistance(row.id, e.currentTarget, row.distanceKm)}
                          onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur(); }}
                        />
                      </td>
                      <For each={handTerms()}>
                        {t => (
                          <td class="lb-sc-td-hand">
                            {/* The column header is hidden on phones, so the control names itself there. */}
                            <span class="lb-sc-mlabel">{termName(t)}</span>
                            <Show
                              when={t.control === 'mark'}
                              fallback={
                                <input
                                  type="number"
                                  class="lb-sc-input lb-sc-amount"
                                  placeholder={t.op === 'multiply' ? '×1' : '0'}
                                  value={entry()?.marks[t.id] ?? ''}
                                  aria-label={`${termName(t)} for ${row.name}`}
                                  onChange={e => {
                                    const v = e.currentTarget.value.trim();
                                    setMark(row.id, t.id, v === '' || !Number.isFinite(Number(v)) ? null : Number(v));
                                  }}
                                />
                              }
                            >
                              <label class="lb-sc-tick">
                                <input
                                  type="checkbox"
                                  checked={entry()?.marks[t.id] != null}
                                  onChange={e => setMark(row.id, t.id, e.currentTarget.checked ? 1 : null)}
                                />
                                <span>{explainerFor(t).badge(t)}</span>
                              </label>
                            </Show>
                          </td>
                        )}
                      </For>
                      <Show when={gauntlet()}>
                        <td class="lb-sc-td-hand">
                          <span class="lb-sc-mlabel">Immune</span>
                          <label class="lb-sc-tick">
                            <input type="checkbox" checked={!!entry()?.immune} aria-label={`${row.name} is immune`} onChange={e => update(row.id, { immune: e.currentTarget.checked })} />
                          </label>
                        </td>
                      </Show>
                      <td class="lb-sc-td-bar">
                        <div class="lb-sc-bar" role="img" aria-label={`${row.name}: ${row.breakdown.map(b => fmtNum(b.points)).join(' + ')}`}>
                          <For keyed={false} each={row.breakdown}>
                            {(b, i) => <div style={{ width: `${(Math.max(0, b().points) / scale()) * 100}%`, background: colors()[i] }} />}
                          </For>
                        </div>
                      </td>
                      <td class="lb-sc-total">
                        <span>{fmtNum(row.points)}</span>
                        <button class="lb-sc-remove" aria-label={`Remove ${row.name}`} title="Remove" onClick={() => remove(row.id)}>×</button>
                      </td>
                    </tr>
                    <Show when={open().has(row.id)}>
                      <tr class="lb-sc-whyrow">
                        <td colspan={columns()}>
                          <div class="lb-sc-whylist">
                            <div class="lb-sc-whyhead">{row.name}: {fmtAway(row.distanceKm)} away, {row.distanceRank === row.rank ? `${ordinal(row.rank)} place` : `${ordinal(row.distanceRank)} by distance, ${ordinal(row.rank)} on points`}</div>
                            <For each={whyLines(row)}>
                              {w => (
                                <div class="lb-sc-whyline">
                                  <span class="lb-sc-dot" style={{ background: w.color }} />
                                  <span class="lb-sc-whyname">{w.name}</span>
                                  <span class="lb-sc-whytext">{w.why}</span>
                                  <span class="lb-sc-whypts">{signed(w.points)}</span>
                                </div>
                              )}
                            </For>
                            <div class="lb-sc-whyline lb-sc-whytotal">
                              <span />
                              <span class="lb-sc-whyname">Total</span>
                              <span class="lb-sc-whytext" />
                              <span class="lb-sc-whypts">{fmtNum(row.points)}</span>
                            </div>
                          </div>
                        </td>
                      </tr>
                    </Show>
                  </>
                );
              }}
            </For>
          </tbody>
        </table>
      </div>

      <div class="flex flex-wrap items-center justify-between gap-3">
        <div class="lb-sc-legend">
          <For keyed={false} each={rules().formula.terms}>
            {(t, i) => <span><i class="lb-sc-dot" style={{ background: colors()[i] }} />{termName(t())}</span>}
          </For>
        </div>
        <button class="lb-analyse" onClick={addDefault}>+ Add a submission</button>
      </div>

      <Show when={gauntlet()}>
        <p class="text-[12px] text-text-muted">
          {outNames().length
            ? `With these submissions, ${outNames().join(', ')} would be eliminated.`
            : 'With these submissions, nobody would be eliminated.'}
          {(props.format.basis ?? 'round') !== 'round'
            ? ' The real cut looks back over several rounds, and this sandbox scores just one.'
            : ''}
        </p>
      </Show>
    </section>
  );
}
