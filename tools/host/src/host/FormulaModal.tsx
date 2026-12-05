import type { JSX } from '@solidjs/web';
import { createEffect, createMemo, createSignal, For, Show } from 'solid-js';
import { Modal } from '@tpg-kit/ui';
import { Button } from '@tpg-kit/ui';
import {
  working,
  setScoring,
  setScoringTies,
  editFormulaTerms,
  setFormula,
  uid,
  allFormulas,
  saveFormulaAs,
  deleteSavedFormula,
  lockedRounds,
} from '../stores/host';
import {
  evaluateFormula,
  formulaErrors,
  expressionError,
  termLabel,
  makeTerm,
  DEFAULT_FORMULA,
  CURVE_SHAPES,
  SCORE_VARIABLES,
  SCORE_FUNCTIONS,
  SAMPLE_SCENARIOS,
} from '@tpg-kit/scoring';
import { assignRanks } from '@tpg-kit/scoring';
import { termName } from '@tpg-kit/scoring';
import { ordinal } from '@tpg-kit/format';
import type {
  Comparator,
  CustomTerm,
  DedupeMode,
  DistanceUnitInput,
  ScorerKind,
  ScoreTerm,
  ScoreTermKind,
  TeamMode,
  TieMode,
  WhenTerm,
} from '@tpg-kit/scoring';
import type { CurveShape } from '@tpg-kit/targets';

interface FormulaModalProps {
  open: boolean;
  onClose: () => void;
}

const MEASUREMENTS = [
  { id: 'closest', label: 'Closest' },
  { id: 'furthest', label: 'Furthest' },
  { id: 'midpoint', label: 'Midpoint' },
];
const RANKINGS = [
  { id: 'higher', label: 'Higher wins' },
  { id: 'lower', label: 'Lower wins' },
];
const DEDUPES = [
  { id: 'last', label: 'Last' },
  { id: 'first', label: 'First' },
  { id: 'best', label: 'Best' },
  { id: 'worst', label: 'Worst' },
];
const DEDUPE_WORDS: Record<DedupeMode, string> = {
  last: 'latest post',
  first: 'first post',
  best: 'best post',
  worst: 'worst post',
};
const TIE_OPTIONS = [
  { id: 'standard', label: 'Standard' },
  { id: 'dense', label: 'Dense' },
  { id: 'none', label: 'No ties' },
];
const TEAM_OPTIONS = [
  { id: 'individual', label: 'Solo' },
  { id: 'all', label: 'All submit' },
  { id: 'any', label: 'Any submits' },
];
const TEAM_CAPTIONS: Record<TeamMode, string> = {
  individual: 'Every player is scored on their own.',
  all: 'Roster teams; every member must submit; scored at the team centroid (midpoint of all members).',
  any: 'Roster teams; the best-placed member who submits represents the whole team.',
};
const TIE_CAPTIONS: Record<TieMode, string> = {
  standard: 'Places run 1, 2, 2, 4 — tied players share a place and the next place skips ahead.',
  dense: 'Places run 1, 2, 2, 3 — tied players share a place and the next place continues.',
  none: 'Places run 1, 2, 3, 4 — every player gets a distinct place.',
};
const DISTANCE_UNITS: DistanceUnitInput[] = ['km', 'm', 'mi', 'ft'];

const COMPARATORS: Comparator[] = ['<', '<=', '>', '>=', '==', '!='];
const ADD_KINDS: { kind: ScoreTermKind; label: string }[] = [
  { kind: 'distance', label: 'Distance' },
  { kind: 'meters', label: 'Distance (m)' },
  { kind: 'rank', label: 'Place' },
  { kind: 'rankValue', label: 'Golf (= place)' },
  { kind: 'when', label: 'Bonus (When)' },
  { kind: 'review', label: 'Bonus (Review)' },
  { kind: 'constant', label: 'Participation' },
  { kind: 'custom', label: 'Custom' },
];

const numInput = 'w-20 px-1.5 py-0.5 bg-bg-tertiary border border-white/10 rounded text-xs text-text-primary focus:outline-none focus:border-accent-blue/50';
const sel = 'px-1.5 py-1 bg-bg-tertiary border border-white/10 rounded text-xs text-text-primary focus:outline-none focus:border-accent-blue/50';

/** Parse a When value field: a bare number stays numeric, anything else is an expression. */
function parseValue(s: string): number | string {
  const t = s.trim();
  if (t === '') return 0;
  return /^-?\d+(\.\d+)?$/.test(t) ? Number(t) : t;
}

// ─── Shared presentational bits ──────────────────────────────

function Segmented(props: { options: { id: string; label: string }[]; value: string; onChange: (id: string) => void }) {
  return (
    <div class="inline-flex flex-wrap gap-0.5 p-0.5 bg-bg-tertiary/60 rounded-lg">
      <For each={props.options}>
        {(o) => (
          <button
            class={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors ${
              props.value === o.id ? 'bg-accent-blue text-white' : 'text-text-secondary hover:text-text-primary hover:bg-white/5'
            }`}
            onClick={() => props.onChange(o.id)}
          >
            {o.label}
          </button>
        )}
      </For>
    </div>
  );
}

function SettingRow(props: { label: string; children: JSX.Element }) {
  return (
    <div class="flex items-start gap-3">
      <div class="w-28 pt-1.5 text-xs font-medium text-text-secondary shrink-0">{props.label}</div>
      <div class="flex-1 min-w-0">{props.children}</div>
    </div>
  );
}

function SectionHeader(props: { title: string; subtitle?: string; right?: JSX.Element }) {
  return (
    <div class="flex items-end justify-between gap-2 mb-2">
      <div>
        <div class="text-sm font-medium text-text-primary">{props.title}</div>
        <Show when={props.subtitle}>
          <div class="text-[11px] text-text-muted">{props.subtitle}</div>
        </Show>
      </div>
      {props.right}
    </div>
  );
}

const UnitOptions = () => <For each={DISTANCE_UNITS}>{(u) => <option value={u}>{u}</option>}</For>;

export function FormulaModal(props: FormulaModalProps) {
  const [saving, setSaving] = createSignal(false);
  const [saveName, setSaveName] = createSignal('');

  // Scoring is frozen once any round is scored — changing the formula, scorer,
  // ties or team play would silently re-rank finished rounds and shift the
  // standings players already saw. Editing is blocked, but a host can deliberately
  // unlock to fix a genuine round-1 mistake. The override resets each time the
  // modal opens so it's never accidentally left open.
  const [override, setOverride] = createSignal(false);
  createEffect(() => {
    if (props.open) setOverride(false);
  });
  const lockedRoundCount = () => lockedRounds().length;
  const locked = () => lockedRoundCount() > 0 && !override();

  const terms = () => working.scoring.formula.terms;
  const editTerms = (fn: (arr: ScoreTerm[]) => void) => {
    if (locked()) return; // guards the drag-reorder path fieldset can't disable
    // Edited on a copy, saved as per-term edits (by id): an index here can't
    // land on the wrong term if another tab reordered meanwhile.
    editFormulaTerms(fn);
  };

  const updateTerm = (i: number, patch: Record<string, unknown>) =>
    editTerms((arr) => {
      Object.assign(arr[i], patch);
    });
  const addTerm = (kind: ScoreTermKind) =>
    editTerms((arr) => {
      arr.push(makeTerm(kind, uid()));
    });
  const removeTerm = (i: number) =>
    editTerms((arr) => {
      arr.splice(i, 1);
    });
  const moveTerm = (i: number, dir: number) =>
    editTerms((arr) => {
      const j = i + dir;
      if (j < 0 || j >= arr.length) return;
      const [x] = arr.splice(i, 1);
      arr.splice(j, 0, x);
    });

  const withWhen = (i: number, fn: (t: WhenTerm) => void) =>
    editTerms((arr) => {
      const t = arr[i];
      if (t.kind === 'when') fn(t);
    });

  const reorderTerm = (from: number, to: number) => {
    if (from === to) return;
    editTerms((arr) => {
      const [x] = arr.splice(from, 1);
      arr.splice(to, 0, x);
    });
  };
  const reorderBranch = (i: number, from: number, to: number) => {
    if (from === to) return;
    withWhen(i, (t) => {
      const [b] = t.branches.splice(from, 1);
      t.branches.splice(to, 0, b);
    });
  };
  /** ↑↓ buttons reuse the reorder helper. */
  const moveBranch = (i: number, j: number, dir: number) => reorderBranch(i, j, j + dir);

  // ─── Drag-and-drop reordering ───
  const [termDrag, setTermDrag] = createSignal<number | null>(null);
  const [termOver, setTermOver] = createSignal<number | null>(null);
  const [branchDrag, setBranchDrag] = createSignal<{ when: number; from: number } | null>(null);
  const [branchOver, setBranchOver] = createSignal<number | null>(null);

  // ─── Saved formulas ───
  const selectedId = createMemo(() => {
    const cur = JSON.stringify(working.scoring.formula);
    return allFormulas().find((f) => JSON.stringify(f.formula) === cur)?.id ?? null;
  });
  function confirmSave() {
    const name = saveName().trim();
    if (!name) return;
    saveFormulaAs(name);
    setSaving(false);
    setSaveName('');
  }

  // ─── Round settings ───
  const ties = () => working.scoring.ties ?? { mode: 'standard' as TieMode, tolerance: 0, unit: 'km' as DistanceUnitInput };
  const setTie = (patch: Partial<{ mode: TieMode; tolerance: number; unit: DistanceUnitInput }>) =>
    setScoringTies(working.scoring.ties ? patch : { ...ties(), ...patch });
  const teamMode = (): TeamMode => working.scoring.teamMode ?? 'individual';

  // ─── Preview ───
  const furthest = () => working.scoring.scorer === 'furthest';
  const [scenarioId, setScenarioId] = createSignal(SAMPLE_SCENARIOS[0].id);
  const scenario = () => SAMPLE_SCENARIOS.find((s) => s.id === scenarioId()) ?? SAMPLE_SCENARIOS[0];
  const preview = createMemo(() => {
    // Best-first: closest wins normally, furthest wins when measuring furthest.
    const distances = [...scenario().distancesKm].sort((a, b) => (furthest() ? b - a : a - b));
    const { ranks, fieldSize } = assignRanks(distances, ties());
    return distances.map((distance, i) => ({
      label: `${ordinal(ranks[i])} — ${distance < 1 ? `${Math.round(distance * 1000)} m` : `${distance.toLocaleString()} km`}`,
      result: evaluateFormula(working.scoring.formula, {
        distance,
        rank: ranks[i],
        count: fieldSize,
        lat: 48.85,
        lng: 2.29,
        isLand: 1,
        furthest: furthest(),
      }),
    }));
  });
  const errors = createMemo(() => formulaErrors(working.scoring.formula));

  // ─── Notes for players (the public board's Scoring page) ───
  // Wording only — a note never changes a score — so it stays editable after
  // scoring locks, outside the locked fieldset. Clearing deletes the key, so an
  // untouched formula stays byte-identical in exports and backups.
  const [notesOpen, setNotesOpen] = createSignal(false);
  const enabledTerms = () =>
    terms()
      .map((t, i) => ({ t, i }))
      .filter((x) => x.t.enabled);
  const notedCount = () => enabledTerms().filter((x) => x.t.note?.trim()).length;
  const setNote = (i: number, text: string) =>
    editFormulaTerms((arr) => {
      const v = text.trim() ? text : undefined;
      if (v) arr[i].note = v;
      else delete arr[i].note;
    });

  return (
    <Modal isOpen={props.open} onClose={props.onClose} title="Scoring formula" size="lg">
      <div class="p-4 md:p-6 space-y-6 max-h-[80vh] overflow-y-auto">
        {/* Scoring lock — frozen once a round is scored */}
        <Show when={lockedRoundCount() > 0}>
          <div class="flex items-start gap-2.5 px-3 py-2.5 rounded-lg border border-accent-orange/30 bg-accent-orange/10">
            <svg class="w-4 h-4 flex-shrink-0 mt-0.5 text-accent-orange" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path
                stroke-linecap="round"
                stroke-linejoin="round"
                stroke-width="2"
                d="M12 15v2m-6 4h12a2 2 0 002-2v-6a2 2 0 00-2-2H6a2 2 0 00-2 2v6a2 2 0 002 2zm10-10V7a4 4 0 00-8 0v4h8z"
              />
            </svg>
            <div class="min-w-0 flex-1 text-[11px] leading-relaxed">
              <span class="text-text-primary font-medium">Scoring is locked.</span>{' '}
              <span class="text-text-secondary">
                {lockedRoundCount()} round{lockedRoundCount() === 1 ? ' is' : 's are'} already scored — changing it now would re-rank finished rounds and shift
                the standings your players have seen.
              </span>
              <button class="ml-1.5 font-medium text-accent-orange hover:underline" onClick={() => setOverride((o) => !o)}>
                {override() ? 'Re-lock' : 'Unlock to edit anyway'}
              </button>
            </div>
          </div>
        </Show>

        {/* All scoring controls freeze together while locked. */}
        <fieldset disabled={locked()} class="min-w-0 border-0 p-0 m-0 space-y-6" classList={{ 'opacity-60': locked() }}>
          {/* Round settings */}
          <section class="rounded-xl border border-white/10 bg-bg-tertiary/20 p-3.5 space-y-3.5">
            <SettingRow label="Measurement">
              <Segmented options={MEASUREMENTS} value={working.scoring.scorer} onChange={(id) => setScoring('scorer', id as ScorerKind)} />
            </SettingRow>

            <SettingRow label="Repeat posts">
              <div class="space-y-1">
                <Segmented options={DEDUPES} value={working.scoring.dedupe} onChange={(id) => setScoring('dedupe', id as DedupeMode)} />
                <p class="text-[11px] text-text-muted">If someone posts more than once, count their {DEDUPE_WORDS[working.scoring.dedupe]}.</p>
              </div>
            </SettingRow>

            <SettingRow label="Team play">
              <div class="space-y-1">
                <Segmented options={TEAM_OPTIONS} value={teamMode()} onChange={(id) => setScoring('teamMode', id as TeamMode)} />
                <p class="text-[11px] text-text-muted">
                  {TEAM_CAPTIONS[teamMode()]}
                  <Show when={teamMode() !== 'individual'}> Define teams in the Players list.</Show>
                </p>
              </div>
            </SettingRow>

            <SettingRow label="Ties">
              <div class="space-y-1.5">
                <Segmented options={TIE_OPTIONS} value={ties().mode} onChange={(id) => setTie({ mode: id as TieMode })} />
                <p class="text-[11px] text-text-muted">{TIE_CAPTIONS[ties().mode]}</p>
                <Show when={ties().mode !== 'none'}>
                  <div class="flex items-center gap-1.5 text-[11px] text-text-secondary">
                    <span>Tie when within</span>
                    <input type="number" class={numInput} value={ties().tolerance} onInput={(e) => setTie({ tolerance: Number(e.currentTarget.value) || 0 })} />
                    <select class={sel} value={ties().unit} onChange={(e) => setTie({ unit: e.currentTarget.value as DistanceUnitInput })}>
                      <UnitOptions />
                    </select>
                  </div>
                </Show>
              </div>
            </SettingRow>

            <SettingRow label="Ranking">
              <div class="space-y-1">
                <Segmented
                  options={RANKINGS}
                  value={working.scoring.lowerWins ? 'lower' : 'higher'}
                  onChange={(id) => setScoring('lowerWins', id === 'lower')}
                />
                <p class="text-[11px] text-text-muted">
                  {working.scoring.lowerWins ? 'Lowest total wins — golf style (pair with the Distance (m) term to score raw metres).' : 'Highest total wins.'}
                </p>
              </div>
            </SettingRow>
          </section>

          {/* Saved formulas */}
          <section>
            <div class="flex items-end justify-between gap-2 mb-2">
              <div class="text-sm font-medium text-text-primary">Start from</div>
              <Show
                when={saving()}
                fallback={
                  <button
                    class="flex items-center gap-1 text-[11px] text-accent-blue hover:text-accent-blue/80"
                    onClick={() => {
                      setSaveName('');
                      setSaving(true);
                    }}
                  >
                    <svg class="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 4v16m8-8H4" />
                    </svg>
                    Save current as…
                  </button>
                }
              >
                <div class="flex items-center gap-1">
                  <input
                    ref={(el) => queueMicrotask(() => el.focus())}
                    class="w-36 px-2 py-1 bg-bg-tertiary border border-white/10 rounded text-xs text-text-primary placeholder:text-text-muted focus:outline-none focus:border-accent-blue/50"
                    placeholder="Formula name"
                    value={saveName()}
                    onInput={(e) => setSaveName(e.currentTarget.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') confirmSave();
                      else if (e.key === 'Escape') {
                        setSaving(false);
                        setSaveName('');
                      }
                    }}
                  />
                  <Button size="sm" disabled={!saveName().trim()} onClick={confirmSave}>
                    Save
                  </Button>
                  <button
                    class="p-1 rounded text-text-muted hover:text-text-primary hover:bg-white/10"
                    title="Cancel"
                    onClick={() => {
                      setSaving(false);
                      setSaveName('');
                    }}
                  >
                    <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 18L18 6M6 6l12 12" />
                    </svg>
                  </button>
                </div>
              </Show>
            </div>
            <div class="flex flex-wrap gap-1.5">
              <For each={allFormulas()}>
                {(f) => (
                  <div
                    class={`inline-flex items-center rounded-lg border text-xs font-medium transition-colors ${
                      selectedId() === f.id
                        ? 'border-accent-blue/60 bg-accent-blue/15 text-text-primary'
                        : 'border-white/10 text-text-secondary hover:text-text-primary hover:bg-white/5'
                    }`}
                  >
                    <button class="pl-2.5 pr-2 py-1" onClick={() => setFormula(JSON.parse(JSON.stringify(f.formula)))}>
                      {f.name}
                    </button>
                    <Show when={!f.builtIn}>
                      <button
                        class="pr-2 pl-0.5 py-1 text-text-muted hover:text-accent-red"
                        title={`Delete "${f.name}"`}
                        onClick={() => deleteSavedFormula(f.id)}
                      >
                        <svg class="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                          <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 18L18 6M6 6l12 12" />
                        </svg>
                      </button>
                    </Show>
                  </div>
                )}
              </For>
            </div>
          </section>

          {/* Terms */}
          <section class="space-y-2">
            <SectionHeader title="Scoring terms" subtitle="Points add up. Drag a card or use ↑↓ to reorder." />
            <For each={terms()}>
              {(term, i) => (
                <div
                  class={`rounded-lg border transition-colors ${
                    term.enabled ? 'border-white/15 bg-white/[0.03]' : 'border-white/5 opacity-60'
                  } ${termOver() === i() && termDrag() !== null && termDrag() !== i() ? 'ring-2 ring-accent-blue/50' : ''} ${
                    termDrag() === i() ? 'opacity-40' : ''
                  }`}
                  onDragOver={(e) => {
                    if (termDrag() !== null) {
                      e.preventDefault();
                      setTermOver(i());
                    }
                  }}
                  onDrop={(e) => {
                    const f = termDrag();
                    if (f !== null) {
                      e.preventDefault();
                      reorderTerm(f, i());
                    }
                    setTermDrag(null);
                    setTermOver(null);
                  }}
                >
                  <div class="flex items-center gap-2 px-2.5 py-1.5">
                    <span
                      draggable={true}
                      onDragStart={(e) => {
                        setTermDrag(i());
                        e.dataTransfer?.setData('text/plain', String(i()));
                      }}
                      onDragEnd={() => {
                        setTermDrag(null);
                        setTermOver(null);
                      }}
                      class="cursor-grab active:cursor-grabbing text-text-muted hover:text-text-secondary select-none leading-none"
                      title="Drag to reorder"
                    >
                      ⠿
                    </span>
                    <input type="checkbox" checked={term.enabled} onChange={(e) => updateTerm(i(), { enabled: e.currentTarget.checked })} />
                    <span class="text-xs font-medium text-text-primary flex-1 truncate">{termLabel(term)}</span>
                    <button
                      class="p-0.5 text-text-muted hover:text-text-primary disabled:opacity-30"
                      disabled={i() === 0}
                      title="Move up"
                      onClick={() => moveTerm(i(), -1)}
                    >
                      ↑
                    </button>
                    <button
                      class="p-0.5 text-text-muted hover:text-text-primary disabled:opacity-30"
                      disabled={i() === terms().length - 1}
                      title="Move down"
                      onClick={() => moveTerm(i(), 1)}
                    >
                      ↓
                    </button>
                    <button class="p-0.5 text-text-muted hover:text-accent-red" title="Remove term" onClick={() => removeTerm(i())}>
                      <svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 18L18 6M6 6l12 12" />
                      </svg>
                    </button>
                  </div>
                  <Show when={term.enabled}>
                    <div class="px-2.5 pb-2.5 pt-0.5 text-[11px] text-text-muted">{renderTermEditor(term, i())}</div>
                  </Show>
                </div>
              )}
            </For>

            {/* Add term */}
            <div class="flex flex-wrap items-center gap-1.5 pt-1">
              <span class="text-[11px] text-text-muted">Add term:</span>
              <For each={ADD_KINDS}>
                {(a) => (
                  <button
                    class="px-2 py-0.5 rounded-md text-[11px] bg-bg-tertiary border border-white/10 text-text-secondary hover:text-text-primary hover:border-accent-blue/50 transition-colors"
                    onClick={() => addTerm(a.kind)}
                  >
                    + {a.label}
                  </button>
                )}
              </For>
            </div>
          </section>

          {/* Errors */}
          <Show when={errors().length > 0}>
            <section class="space-y-0.5 rounded-lg border border-accent-orange/30 bg-accent-orange/10 px-3 py-2">
              <For each={errors()}>{(e) => <div class="text-[11px] text-accent-orange">⚠ {e}</div>}</For>
            </section>
          </Show>

          {/* Preview */}
          <section>
            <SectionHeader
              title="Preview"
              subtitle={`${scenario().caption} · ${working.scoring.scorer}`}
              right={<Segmented options={SAMPLE_SCENARIOS.map((s) => ({ id: s.id, label: s.label }))} value={scenarioId()} onChange={setScenarioId} />}
            />
            <div class="bg-bg-primary border border-white/10 rounded-lg divide-y divide-white/5 max-h-64 overflow-y-auto">
              <For each={preview()}>
                {(p) => (
                  <div class="px-3 py-1.5">
                    <div class="flex items-center justify-between text-xs">
                      <span class="text-text-secondary">{p.label}</span>
                      <span class="font-semibold text-accent-green">{p.result.total.toLocaleString()}</span>
                    </div>
                    <Show when={p.result.breakdown.length > 0}>
                      <div class="text-[10px] text-text-muted truncate">
                        {p.result.breakdown.map((b) => `${b.label.split(' ')[0]} ${b.points}`).join(' · ')}
                      </div>
                    </Show>
                  </div>
                )}
              </For>
            </div>
          </section>
        </fieldset>

        {/* For players — outside the lock: notes never change a score. */}
        <Show when={enabledTerms().length > 0}>
          <section class="rounded-xl border border-white/10 bg-bg-tertiary/20">
            <button
              class="w-full flex items-center justify-between gap-2 px-3.5 py-2.5 text-left"
              aria-expanded={notesOpen()}
              onClick={() => setNotesOpen((o) => !o)}
            >
              <span>
                <span class="block text-sm font-medium text-text-primary">Explain it for players</span>
                <span class="block text-[11px] text-text-muted">
                  {notedCount() === 0
                    ? "Optional notes, shown under each rule on the public board's Scoring page."
                    : `${notedCount()} of ${enabledTerms().length} rules explained — shown on the public board's Scoring page.`}
                </span>
              </span>
              <svg
                class={`w-4 h-4 shrink-0 text-text-muted transition-transform ${notesOpen() ? 'rotate-180' : ''}`}
                fill="none"
                stroke="currentColor"
                viewBox="0 0 24 24"
              >
                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M19 9l-7 7-7-7" />
              </svg>
            </button>
            <Show when={notesOpen()}>
              <div class="px-3.5 pb-3.5 space-y-3">
                <p class="text-[11px] text-text-muted">
                  The board already explains every rule in plain English. Add your own words where players need more — what earns a hand-given bonus, or what a
                  custom formula is for. Notes never change a score, so you can edit them any time.
                </p>
                <For each={enabledTerms()}>
                  {(x) => (
                    <label class="block space-y-1">
                      <span class="text-xs font-medium text-text-secondary">{termName(x.t)}</span>
                      <textarea
                        rows={2}
                        class="w-full px-2 py-1.5 bg-bg-tertiary border border-white/10 rounded-lg text-xs text-text-primary placeholder:text-text-muted/60 focus:outline-none focus:border-accent-blue/50 resize-y"
                        placeholder={
                          x.t.kind === 'review'
                            ? 'What earns it? e.g. “your photo shows a named landmark”'
                            : 'Anything players should know about this rule (optional)'
                        }
                        value={x.t.note ?? ''}
                        onChange={(e) => setNote(x.i, e.currentTarget.value)}
                      />
                    </label>
                  )}
                </For>
              </div>
            </Show>
          </section>
        </Show>

        {/* Footer */}
        <div class="flex items-center justify-between pt-1">
          <button
            class="text-[11px] text-text-muted hover:text-text-secondary disabled:opacity-40 disabled:cursor-not-allowed disabled:hover:text-text-muted"
            disabled={locked()}
            onClick={() => {
              if (!locked()) setFormula(JSON.parse(JSON.stringify(DEFAULT_FORMULA)));
            }}
          >
            Reset to Main TPG
          </button>
          <Button size="sm" onClick={props.onClose}>
            Done
          </Button>
        </div>
      </div>
    </Modal>
  );

  // ─── Per-kind editors ───

  function renderTermEditor(term: ScoreTerm, i: number) {
    switch (term.kind) {
      case 'distance':
        return (
          <div class="flex items-center gap-1.5 flex-wrap">
            <span>max</span>
            <input type="number" class={numInput} value={term.maxPoints} onInput={(e) => updateTerm(i, { maxPoints: Number(e.currentTarget.value) || 0 })} />
            <span>pts at 0, → 0 at</span>
            <input type="number" class={numInput} value={term.zeroKm} onInput={(e) => updateTerm(i, { zeroKm: Number(e.currentTarget.value) || 0 })} />
            <span>km, curve</span>
            <select class={sel} value={term.shape ?? 'linear'} onChange={(e) => updateTerm(i, { shape: e.currentTarget.value as CurveShape })}>
              <For each={CURVE_SHAPES}>{(s) => <option value={s.value}>{s.label}</option>}</For>
            </select>
          </div>
        );
      case 'rank':
        return (
          <div class="flex items-center gap-1.5 flex-wrap">
            <span>1st gets</span>
            <input type="number" class={numInput} value={term.maxPoints} onInput={(e) => updateTerm(i, { maxPoints: Number(e.currentTarget.value) || 0 })} />
            <span>pts, last gets 0, curve</span>
            <select class={sel} value={term.shape ?? 'linear'} onChange={(e) => updateTerm(i, { shape: e.currentTarget.value as CurveShape })}>
              <For each={CURVE_SHAPES}>{(s) => <option value={s.value}>{s.label}</option>}</For>
            </select>
          </div>
        );
      case 'rankValue':
        return <span>Points equal the finishing place (1st = 1, 2nd = 2…).</span>;
      case 'meters':
        return <span>Points equal the distance to the target in metres (1 km = 1000). Pair with “lower wins”.</span>;
      case 'constant':
        return (
          <div class="flex items-center gap-1.5">
            <input type="number" class={numInput} value={term.value} onInput={(e) => updateTerm(i, { value: Number(e.currentTarget.value) || 0 })} />
            <span>pts for everyone</span>
          </div>
        );
      case 'when':
        return <WhenEditor term={term} index={i} />;
      case 'review':
        return (
          <div class="space-y-1.5">
            <div class="flex items-center gap-1.5 flex-wrap">
              <span>Review gets</span>
              <select class={sel} value={term.control} onChange={(e) => updateTerm(i, { control: e.currentTarget.value })}>
                <option value="mark">a checkbox</option>
                <option value="amount">an amount box</option>
              </select>
              <span>per submission,</span>
              <select class={sel} value={term.op} onChange={(e) => updateTerm(i, { op: e.currentTarget.value })}>
                <option value="add">adding</option>
                <option value="multiply">multiplying by</option>
              </select>
              <Show when={term.control === 'mark'} fallback={<span>{term.op === 'multiply' ? 'the typed factor' : 'the typed points'}</span>}>
                <input
                  type="number"
                  class={numInput}
                  value={term.amount ?? (term.op === 'multiply' ? 1 : 0)}
                  onInput={(e) => updateTerm(i, { amount: Number(e.currentTarget.value) || 0 })}
                />
                <Show when={term.op === 'add'}>
                  <span>pts</span>
                </Show>
              </Show>
            </div>
            <input
              class="w-64 max-w-full px-1.5 py-0.5 bg-bg-tertiary border border-white/10 rounded text-xs text-text-primary placeholder:text-text-muted/60 focus:outline-none focus:border-accent-blue/50"
              placeholder="Name it for Review — e.g. Landmark bonus"
              value={term.label ?? ''}
              onInput={(e) => updateTerm(i, { label: e.currentTarget.value.trim() ? e.currentTarget.value : undefined })}
            />
            <div class="text-[10px] text-text-muted">
              Applied by hand on each submission in Review
              {term.op === 'multiply' ? ' — multiplies everything above this term.' : term.control === 'amount' ? ' (negative points work as a penalty).' : '.'}
            </div>
          </div>
        );
      case 'custom':
        return <CustomEditor term={term} onExpr={(v) => updateTerm(i, { expr: v })} />;
    }
  }

  function WhenEditor(p: { term: WhenTerm; index: number }) {
    const i = () => p.index;
    return (
      <div class="space-y-1.5">
        <div class="text-[10px] text-text-muted">First matching branch wins (top = highest priority).</div>
        <For each={p.term.branches}>
          {(branch, j) => (
            <div
              class={`flex items-start gap-1.5 px-2 py-1.5 rounded bg-bg-primary/60 border transition-colors ${
                branchOver() === j() && branchDrag()?.when === i() && branchDrag()?.from !== j()
                  ? 'border-accent-blue/60 ring-1 ring-accent-blue/40'
                  : 'border-white/10'
              } ${branchDrag()?.when === i() && branchDrag()?.from === j() ? 'opacity-40' : ''}`}
              onDragOver={(e) => {
                if (branchDrag()?.when === i()) {
                  e.preventDefault();
                  setBranchOver(j());
                }
              }}
              onDrop={(e) => {
                const d = branchDrag();
                if (d?.when === i()) {
                  e.preventDefault();
                  reorderBranch(i(), d.from, j());
                }
                setBranchDrag(null);
                setBranchOver(null);
              }}
            >
              <span
                draggable={true}
                onDragStart={(e) => {
                  setBranchDrag({ when: i(), from: j() });
                  e.dataTransfer?.setData('text/plain', String(j()));
                }}
                onDragEnd={() => {
                  setBranchDrag(null);
                  setBranchOver(null);
                }}
                class="mt-0.5 w-4 h-4 flex items-center justify-center rounded text-[9px] font-semibold bg-accent-blue/15 text-accent-blue flex-shrink-0 cursor-grab active:cursor-grabbing select-none"
                title={`Priority ${j() + 1} — drag to reorder; higher branches win first`}
              >
                {j() + 1}
              </span>
              <span class="text-text-muted pt-1">when</span>
              <div class="flex-1 space-y-1">
                <For each={branch.conditions}>
                  {(cond, k) => (
                    <div class="flex items-center gap-1 flex-wrap">
                      <select
                        class={sel}
                        value={cond.left}
                        onChange={(e) =>
                          withWhen(i(), (t) => {
                            t.branches[j()].conditions[k()].left = e.currentTarget.value;
                          })
                        }
                      >
                        <For each={SCORE_VARIABLES}>{(v) => <option value={v.key}>{v.label}</option>}</For>
                      </select>
                      <select
                        class={sel}
                        value={cond.op}
                        onChange={(e) =>
                          withWhen(i(), (t) => {
                            t.branches[j()].conditions[k()].op = e.currentTarget.value as Comparator;
                          })
                        }
                      >
                        <For each={COMPARATORS}>{(op) => <option value={op}>{op}</option>}</For>
                      </select>
                      <input
                        type="number"
                        class={numInput}
                        value={cond.right}
                        onInput={(e) =>
                          withWhen(i(), (t) => {
                            t.branches[j()].conditions[k()].right = Number(e.currentTarget.value) || 0;
                          })
                        }
                      />
                      <Show when={cond.left === 'distance'}>
                        <select
                          class={sel}
                          value={cond.unit ?? 'km'}
                          onChange={(e) =>
                            withWhen(i(), (t) => {
                              t.branches[j()].conditions[k()].unit = e.currentTarget.value as DistanceUnitInput;
                            })
                          }
                        >
                          <UnitOptions />
                        </select>
                      </Show>
                      <Show when={branch.conditions.length > 1}>
                        <button
                          class="text-text-muted hover:text-accent-red"
                          title="Remove condition"
                          onClick={() =>
                            withWhen(i(), (t) => {
                              t.branches[j()].conditions.splice(k(), 1);
                            })
                          }
                        >
                          ×
                        </button>
                      </Show>
                      <Show when={k() < branch.conditions.length - 1}>
                        <span class="text-text-muted">and</span>
                      </Show>
                    </div>
                  )}
                </For>
                <button
                  class="text-[10px] text-accent-blue hover:text-accent-blue/80"
                  onClick={() =>
                    withWhen(i(), (t) => {
                      t.branches[j()].conditions.push({ left: 'rank', op: '==', right: 1 });
                    })
                  }
                >
                  + and
                </button>
              </div>
              <span class="text-text-muted pt-1">→</span>
              <input
                class="w-24 px-1.5 py-0.5 bg-bg-tertiary border border-white/10 rounded text-xs text-text-primary"
                value={String(branch.value)}
                title="A number, or an expression like distance * 10"
                onInput={(e) =>
                  withWhen(i(), (t) => {
                    t.branches[j()].value = parseValue(e.currentTarget.value);
                  })
                }
              />
              <div class="flex items-center gap-0.5 pt-0.5 flex-shrink-0">
                <button
                  class="px-0.5 text-text-muted hover:text-text-primary disabled:opacity-30"
                  disabled={j() === 0}
                  title="Higher priority"
                  onClick={() => moveBranch(i(), j(), -1)}
                >
                  ↑
                </button>
                <button
                  class="px-0.5 text-text-muted hover:text-text-primary disabled:opacity-30"
                  disabled={j() === p.term.branches.length - 1}
                  title="Lower priority"
                  onClick={() => moveBranch(i(), j(), 1)}
                >
                  ↓
                </button>
                <button
                  class="px-0.5 text-text-muted hover:text-accent-red"
                  title="Remove branch"
                  onClick={() =>
                    withWhen(i(), (t) => {
                      t.branches.splice(j(), 1);
                    })
                  }
                >
                  <svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 18L18 6M6 6l12 12" />
                  </svg>
                </button>
              </div>
            </div>
          )}
        </For>
        <div class="flex items-center justify-between">
          <button
            class="text-[10px] text-accent-blue hover:text-accent-blue/80"
            onClick={() =>
              withWhen(i(), (t) => {
                t.branches.push({ id: uid(), conditions: [{ left: 'rank', op: '==', right: 1 }], value: 0 });
              })
            }
          >
            + branch
          </button>
          <div class="flex items-center gap-1.5">
            <span class="text-text-muted">otherwise →</span>
            <input
              class="w-24 px-1.5 py-0.5 bg-bg-tertiary border border-white/10 rounded text-xs text-text-primary"
              value={String(p.term.otherwise)}
              onInput={(e) =>
                withWhen(i(), (t) => {
                  t.otherwise = parseValue(e.currentTarget.value);
                })
              }
            />
          </div>
        </div>
      </div>
    );
  }
}

/** Custom-expression term editor with a variable/function palette that inserts at the caret. */
function CustomEditor(props: { term: CustomTerm; onExpr: (v: string) => void }) {
  let ref!: HTMLInputElement;
  const insert = (token: string) => {
    const v = props.term.expr;
    const s = ref.selectionStart ?? v.length;
    const e = ref.selectionEnd ?? v.length;
    props.onExpr(v.slice(0, s) + token + v.slice(e));
    queueMicrotask(() => {
      ref.focus();
      const p = s + token.length;
      ref.setSelectionRange(p, p);
    });
  };
  const err = () => expressionError(props.term.expr);
  const keepFocus = (ev: MouseEvent) => ev.preventDefault();

  return (
    <div class="space-y-1.5">
      <input
        ref={ref}
        spellcheck={false}
        class={`w-full px-2 py-1.5 bg-bg-tertiary border rounded text-xs font-mono text-text-primary focus:outline-none ${
          err() ? 'border-accent-red/60' : 'border-white/10 focus:border-accent-blue/50'
        }`}
        value={props.term.expr}
        onInput={(e) => props.onExpr(e.currentTarget.value)}
      />
      <Show when={err()}>
        <div class="text-[10px] text-accent-red">{err()}</div>
      </Show>
      <div class="flex flex-wrap gap-1">
        <For each={SCORE_VARIABLES}>
          {(v) => (
            <button
              class="px-1.5 py-0.5 rounded text-[10px] font-mono bg-bg-primary border border-white/10 text-accent-blue hover:bg-accent-blue/10"
              title={v.hint}
              onMouseDown={keepFocus}
              onClick={() => insert(v.key)}
            >
              {v.label}
            </button>
          )}
        </For>
        <For each={SCORE_FUNCTIONS}>
          {(fn) => (
            <button
              class="px-1.5 py-0.5 rounded text-[10px] font-mono bg-bg-primary border border-white/10 text-text-secondary hover:bg-white/5"
              title={fn.hint}
              onMouseDown={keepFocus}
              onClick={() => insert(fn.token.split('(')[0] + '(')}
            >
              {fn.token.split('(')[0]}
            </button>
          )}
        </For>
      </div>
    </div>
  );
}
