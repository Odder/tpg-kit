import { createMemo, createSignal, For, Show } from 'solid-js';
import { Modal } from '@tpg-kit/ui';
import { Button } from '@tpg-kit/ui';
import {
  working,
  liveTargets,
  liveTargetMode,
  announcements,
  announcementExtras,
  updateAnnouncement,
  setAnnouncementLine,
  removeAnnouncement,
  currentRound,
  ensureFirstRound,
  setRoundTimes,
  resolveMapLink,
  DEFAULT_TEMPLATE,
  DEFAULT_TARGET_LINE,
  DEFAULT_LINE_TARGET_LINE,
  DEFAULT_RESULT_LINE,
  announcementOptions,
} from '../stores/host';
import { renderAnnouncement, splitDiscordMessages, buildTargetsMapUrl, parseResultsArg } from '@tpg-kit/format';
import { flagEnabled } from '@tpg-kit/shell/flags';
import {
  MESSAGE_VARIABLES,
  TARGET_VARIABLES,
  DISCORD_SNIPPETS,
  sampleTargetsFor,
  isAnnouncementVariable,
  describeAnnouncementToken,
  announcementVariableFor,
  announcementFormatValue,
  applyAnnouncementFormat,
  paletteOnSite,
} from '@tpg-kit/format';
import {
  exportVariables,
  baseVariableName,
  activeGroupValue,
  applyGroupOption,
  buildToken,
  tokenParts,
  UNIT_DIM,
  EXPORT_SEPARATORS,
  type ModifierGroup,
} from '@tpg-kit/format';
import { DiscordPreview, PreviewToggle, RawPreview } from './DiscordPreview';
import { TemplateEditor, VariablePalette, type TemplateEditorApi, type ChipFormatGroup } from './TemplateEditor';
import type { TokenVocabulary } from './TokenInput';

interface AnnouncementModalProps {
  open: boolean;
  onClose: () => void;
  /** Which announcement is being edited. */
  announcementId: string | null;
}

/** The announcement token language, for TokenInput's chips + tooltips. */
const ANNOUNCEMENT_VOCAB: TokenVocabulary = {
  isKnown: isAnnouncementVariable,
  describe: (raw) => describeAnnouncementToken(raw, announcementOptions().siteUrl),
  escapes: false,
};

/** The base name of a raw token, case preserved: "{resultCount:top:3}" → "resultCount". */
const tokenBase = (token: string) => token.slice(1).split(/[:}]/)[0];

// The one {results} token filters the leaderboard by a range and renders the
// rows as lines, or — with an inline "fact" — as a single joined value (the old
// {winner}/{podium}). The panel is: which range (Show) · its amount · how to
// render (As).
const RESULT_FACTS = ['mention', 'name', 'distance', 'points', 'coords', 'location', 'maps'];
const RESULT_KINDS = [
  { value: '', label: 'Everyone' },
  { value: 'top', label: 'Top N' },
  { value: 'bottom', label: 'Bottom N' },
  { value: 'place', label: 'Place' },
  { value: 'places', label: 'Places A–B' },
  { value: 'within', label: 'Within (≤ dist)' },
  { value: 'beyond', label: 'Beyond (> dist)' },
  { value: 'points', label: 'Points' },
];
const KIND_DEFAULT: Record<string, string> = { top: '3', bottom: '2', place: '1', places: '2-5', within: '5', beyond: '5', points: '4000' };
const KIND_PLACEHOLDER: Record<string, string> = { ...KIND_DEFAULT, places: '2-5', points: '4000 or 2000-5000' };
const FACT_LABEL: Record<string, string> = { mention: 'tag (@mention)', maps: 'map link' };

// Kinds whose amount is an "A-B" span — a single number input can't hold it, so
// they get a two-field range control. Placeholders label each bound; points'
// upper bound is optional (a lone lower bound means "N or more").
const RANGE_KINDS = new Set(['places', 'points']);
const RANGE_PLACEHOLDER: Record<string, [string, string]> = {
  places: ['2', '5'],
  points: ['min', 'max (opt.)'],
};

/** Split an "A-B" spec into its bounds: "2-5" → ['2','5'], "4000" → ['4000',''], '' → ['','']. */
function specBounds(spec: string): [string, string] {
  const [a = '', b = ''] = spec.split('-');
  return [a.trim(), b.trim()];
}

/** Join two bounds back into a spec: both → "A-B", one → "A" (a lone lower bound), none → "". */
function boundsSpec(from: string, to: string): string {
  const a = from.trim(),
    b = to.trim();
  return a && b ? `${a}-${b}` : a || b;
}

/** Parse a results token (the renderer's own parser, so the two can't disagree):
 *  "{results:place:1:distance:mi}" → { kind, spec, fact, factArgs }. */
function resultFilter(token: string): { kind: string; spec: string; fact: string; factArgs: string[] } {
  const p = parseResultsArg(announcementFormatValue(token));
  return { kind: p.kind, spec: p.spec, fact: p.fact ?? '', factArgs: p.factArgs };
}

/** Rebuild a results token from its pieces. An empty kind + a fact keeps the
 *  empty slot ("{results::mention}" = everyone, joined). */
function buildResult(base: string, kind: string, spec: string, fact: string, factArgs: string[] = []): string {
  const segs: string[] = [];
  if (kind) {
    segs.push(kind);
    if (spec) segs.push(spec);
  } else if (fact) segs.push('');
  if (fact && base.toLowerCase() === 'results') segs.push(fact, ...factArgs);
  return segs.length ? `{${base}:${segs.join(':')}}` : `{${base}}`;
}

// Distance bands (within/beyond) are in the host's unit unless the amount names
// its own: "within:500m", "beyond:3mi".
const DISTANCE_KINDS = new Set(['within', 'beyond']);

/** "500m" → { n: '500', unit: 'm' }; "5" → { n: '5', unit: '' }. */
function amountParts(spec: string): { n: string; unit: string } {
  const m = /^(\d*\.?\d*)\s*([a-z]*)$/i.exec(spec.trim());
  return m ? { n: m[1], unit: m[2].toLowerCase() } : { n: spec, unit: '' };
}

/** The result-line token an inline fact borrows — its modifiers come from there. */
const FACT_EXPORT_KEY: Record<string, string> = {
  name: 'name',
  distance: 'distance',
  points: 'points',
  coords: 'coords',
  maps: 'gmaps',
};

/**
 * The selected fact's own modifier groups ({distance}'s unit and format, {coords}'
 * decimals, …), read from the export registry. `args` reads the fact's modifiers
 * off a token and `withArgs` writes them back — {results} and the older {winner}
 * keep them in different places.
 */
function factGroups(fact: string, args: (token: string) => string[], withArgs: (token: string, args: string[]) => string): ChipFormatGroup[] {
  const key = FACT_EXPORT_KEY[fact];
  const v = key ? exportVariables(working.scoring.scorer).find((x) => baseVariableName(x.token) === key) : undefined;
  return (v?.groups ?? []).map((group: ModifierGroup) => ({
    name: group.name,
    options: group.options,
    active: (t: string) => activeGroupValue(buildToken(key, args(t)), group),
    apply: (t: string, value: string) => withArgs(t, tokenParts(applyGroupOption(buildToken(key, args(t)), group, value)).args),
  }));
}

/** {winner:distance:mi} → { fact: 'distance', args: ['mi'] }; a bare {winner} is its name. */
function winnerFact(token: string): { fact: string; args: string[] } {
  const [fact = '', ...args] = announcementFormatValue(token).split(':');
  return { fact: fact || 'name', args: args.filter(Boolean) };
}

/** The older {winner} shorthand: its fact picker, plus that fact's own modifiers. */
function winnerGroups(token: string): ChipFormatGroup[] {
  const v = announcementVariableFor(token);
  const write = (t: string, fact: string, args: string[]) => applyAnnouncementFormat(t, fact === 'name' && args.length === 0 ? '' : [fact, ...args].join(':'));
  return [
    {
      options: v?.formats ?? [],
      active: (t) => {
        const w = winnerFact(t);
        return w.fact === 'name' ? '' : w.fact;
      },
      apply: (t, fact) => {
        const w = winnerFact(t);
        const f = fact || 'name';
        return write(t, f, f === w.fact ? w.args : []);
      },
    },
    ...factGroups(
      winnerFact(token).fact,
      (t) => winnerFact(t).args,
      (t, args) => write(t, winnerFact(t).fact, args),
    ),
  ];
}

/**
 * {results}/{resultCount} carry a range with numbers ({results:places:2-5}) and,
 * for {results}, an inline fact ({results:place:1:mention}) — so their panel is a
 * kind picker, a typed amount, and (results only) a render mode, rather than
 * fixed preset chips.
 */
function resultFilterGroups(token: string): ChipFormatGroup[] {
  const base = tokenBase(token);
  const isResults = base.toLowerCase() === 'results';
  const f = resultFilter(token);
  const groups: ChipFormatGroup[] = [
    {
      name: 'Show',
      options: RESULT_KINDS,
      active: (t) => resultFilter(t).kind,
      apply: (t, k) => {
        const p = resultFilter(t);
        const spec = k ? (p.kind === k ? p.spec : (KIND_DEFAULT[k] ?? '')) : '';
        return buildResult(base, k, spec, p.fact, p.factArgs);
      },
    },
  ];
  if (f.kind && RANGE_KINDS.has(f.kind)) {
    const [fromPlaceholder, toPlaceholder] = RANGE_PLACEHOLDER[f.kind] ?? ['', ''];
    groups.push({
      name: 'Amount',
      options: [],
      range: {
        fromPlaceholder,
        toPlaceholder,
        active: (t) => specBounds(resultFilter(t).spec),
        apply: (t, from, to) => {
          const p = resultFilter(t);
          return buildResult(base, p.kind, boundsSpec(from, to), p.fact, p.factArgs);
        },
      },
    });
  } else if (DISTANCE_KINDS.has(f.kind)) {
    // A distance band: the number, then the unit it's in (default = the host's).
    groups.push({
      name: 'Amount',
      options: [],
      input: {
        placeholder: KIND_PLACEHOLDER[f.kind] ?? '',
        active: (t) => amountParts(resultFilter(t).spec).n,
        apply: (t, value) => {
          const p = resultFilter(t);
          return buildResult(base, p.kind, `${value.trim()}${amountParts(p.spec).unit}`, p.fact, p.factArgs);
        },
      },
    });
    groups.push({
      name: 'Amount in',
      options: UNIT_DIM.options(working.scoring.scorer),
      active: (t) => amountParts(resultFilter(t).spec).unit,
      apply: (t, unit) => {
        const p = resultFilter(t);
        const n = amountParts(p.spec).n || KIND_DEFAULT[p.kind] || '5';
        return buildResult(base, p.kind, `${n}${unit}`, p.fact, p.factArgs);
      },
    });
  } else if (f.kind) {
    groups.push({
      name: 'Amount',
      options: [],
      input: {
        placeholder: KIND_PLACEHOLDER[f.kind] ?? '',
        active: (t) => resultFilter(t).spec,
        apply: (t, value) => {
          const p = resultFilter(t);
          return buildResult(base, p.kind, value.trim(), p.fact, p.factArgs);
        },
      },
    });
  }
  if (isResults) {
    groups.push({
      name: 'As',
      options: [{ value: '', label: 'each on a line' }, ...RESULT_FACTS.map((v) => ({ value: v, label: FACT_LABEL[v] ?? v }))],
      active: (t) => resultFilter(t).fact,
      // A different fact starts from its own defaults: "mi" means nothing to points.
      apply: (t, fact) => {
        const p = resultFilter(t);
        return buildResult(base, p.kind, p.spec, fact, fact === p.fact ? p.factArgs : []);
      },
    });
    if (f.fact) {
      groups.push(
        ...factGroups(
          f.fact,
          (t) => resultFilter(t).factArgs,
          (t, args) => {
            const p = resultFilter(t);
            return buildResult(base, p.kind, p.spec, p.fact, args);
          },
        ),
      );
    }
  }
  return groups;
}

// ─── {missing} / {missingCount} panel ──
// Two independent choices: WHO counts as missing (everyone, or only players who
// participated in one of the last N rounds — with N editable) and, for
// {missing}, how the list renders. Opt-outs are filtered upstream, always.

const MISSING_STYLES = [
  { value: '', label: '@mentions' },
  { value: 'names', label: 'names, comma-separated' },
  { value: 'list', label: 'bullet list' },
];

/** Parse a missing token's arg: "{missing:played:2:list}" → { within: '2', style: 'list' }. */
function missingFilter(token: string): { within: string; style: string } {
  const parts = announcementFormatValue(token).split(':').filter(Boolean);
  let within = '';
  let style = '';
  for (let i = 0; i < parts.length; i++) {
    if (parts[i] === 'played') {
      within = /^\d+$/.test(parts[i + 1] ?? '') ? parts[++i] : '1';
    } else {
      style = parts[i];
    }
  }
  return { within, style };
}

/** Rebuild a missing token from its pieces (canonical order: filter, then style). */
function buildMissing(base: string, within: string, style: string): string {
  const segs: string[] = [];
  if (within) segs.push('played', within);
  if (style) segs.push(style);
  return segs.length ? `{${base}:${segs.join(':')}}` : `{${base}}`;
}

function missingFilterGroups(token: string): ChipFormatGroup[] {
  const base = tokenBase(token);
  const f = missingFilter(token);
  const groups: ChipFormatGroup[] = [
    {
      name: 'Who',
      options: [
        { value: '', label: 'everyone missing' },
        { value: 'played', label: 'played one of the last N rounds' },
      ],
      active: (t) => (missingFilter(t).within ? 'played' : ''),
      apply: (t, kind) => {
        const p = missingFilter(t);
        return buildMissing(base, kind ? p.within || '1' : '', p.style);
      },
    },
  ];
  if (f.within) {
    groups.push({
      name: 'Rounds',
      options: [],
      input: {
        placeholder: '1',
        active: (t) => missingFilter(t).within,
        apply: (t, value) => {
          const p = missingFilter(t);
          const n = value.trim().replace(/\D/g, '');
          return buildMissing(base, n || '1', p.style);
        },
      },
    });
  }
  if (base.toLowerCase() === 'missing') {
    groups.push({
      name: 'As',
      options: MISSING_STYLES,
      active: (t) => missingFilter(t).style,
      apply: (t, style) => {
        const p = missingFilter(t);
        return buildMissing(base, p.within, style);
      },
    });
  }
  return groups;
}

/** Chip-format groups for the panel — a variable's `formats` list is one group,
 *  except {results}/{resultCount} (kind picker + editable amount) and
 *  {missing}/{missingCount} (participation filter + render style). */
function announcementFormats(token: string): ChipFormatGroup[] | null {
  const base = tokenBase(token).toLowerCase();
  if (base === 'results' || base === 'resultcount') return resultFilterGroups(token);
  if (base === 'missing' || base === 'missingcount') return missingFilterGroups(token);
  if (base === 'winner') return winnerGroups(token);
  const v = announcementVariableFor(token);
  if (!v?.formats?.length) return null;
  return [{ options: v.formats, active: announcementFormatValue, apply: applyAnnouncementFormat }];
}

/** The per-result line runs on the leaderboard export vocabulary; the chip
 *  format panel adapts that registry's modifier groups (unit, decimals, …). */
function resultFormatsFor(variables: ReturnType<typeof exportVariables>) {
  return (token: string): ChipFormatGroup[] | null => {
    const name = baseVariableName(token);
    const v = variables.find((x) => baseVariableName(x.token) === name);
    if (!v?.groups?.length) return null;
    return v.groups.map((group) => ({
      name: group.name,
      options: group.options,
      active: (t: string) => activeGroupValue(t, group),
      apply: (t: string, value: string) => applyGroupOption(t, group, value),
    }));
  };
}

/**
 * The announcement editor: name, message body and per-target line in the
 * shared TemplateEditor engine (chips, palettes, click-a-chip formats — the
 * same editor as the CSV export), with a live Discord ⇄ raw preview.
 */
export function AnnouncementModal(props: AnnouncementModalProps) {
  let editor: TemplateEditorApi | undefined;
  const [rawView, setRawView] = createSignal(false);

  const a = createMemo(() => announcements().find((x) => x.id === props.announcementId) ?? null);
  const patch = (field: 'template' | 'targetLine' | 'name' | 'resultLine', value: string) => {
    const cur = a();
    if (cur) updateAnnouncement(cur.id, { [field]: value });
  };

  // The shape the round's targets actually have: once the Round Target card
  // holds targets it decides, so a hand-entered line round offers the same
  // {lat2}/{coords2} variables a generated one does. Empty card → the generator's
  // mode, which is what the round is about to become.
  const previewMode = createMemo(() => (liveTargets().length > 0 ? liveTargetMode() : (working.generation.targetMode ?? 'point')));
  const isLine = () => previewMode() === 'line';

  // The per-result line ({results}/{podium}) uses the leaderboard export
  // vocabulary, tuned to the scoring mode like the export editor.
  const scorer = () => working.scoring.scorer;
  // `announcement: true` surfaces {mention} — the Discord-tag token that only
  // makes sense here, where discordTags feed the render context.
  const resultVariables = createMemo(() => exportVariables(scorer(), { announcement: true }));
  const resultFormats = createMemo(() => resultFormatsFor(resultVariables()));

  // The line editor is LOCAL to the selected list variable: it appears only
  // while a {targets}/{podium}/{results} chip is focused, and edits that
  // variable's own line (keyed by base) — so two list variables can differ.
  const [activeChip, setActiveChip] = createSignal<string | null>(null);
  const activeLineBase = createMemo<'targets' | 'podium' | 'results' | null>(() => {
    const chip = activeChip();
    if (!chip) return null;
    const base = tokenBase(chip).toLowerCase();
    // An inline-fact {results} renders no per-row line, so don't offer the editor.
    if (base === 'results' && resultFilter(chip).fact) return null;
    return base === 'targets' || base === 'podium' || base === 'results' ? (base as 'targets' | 'podium' | 'results') : null;
  });

  /** The line template currently in force for a base (override → legacy → stock). */
  const lineValue = (base: 'targets' | 'podium' | 'results'): string => {
    const cur = a();
    if (!cur) return '';
    return (
      cur.lineTemplates?.[base] ?? (base === 'targets' ? cur.targetLine : cur.resultLine) ?? (base === 'targets' ? DEFAULT_TARGET_LINE : DEFAULT_RESULT_LINE)
    );
  };

  // Preview on the real round when one exists, else believable sample targets.
  // "Real" is whatever the Round Target card holds — a target the host typed in
  // over a generated one is just as real.
  const previewTargets = createMemo(() => (liveTargets().length > 0 ? liveTargets() : sampleTargetsFor(previewMode())));
  const usingSample = () => liveTargets().length === 0;

  /** Generation settings for the preview, carrying the round's real shape. */
  const previewGeneration = () => ({ ...working.generation, targetMode: previewMode() });

  // Preview {results} on the REAL live leaderboard — no boilerplate names. It's
  // empty until the round has submissions; sample TARGETS still stand in for
  // shape, but the finisher rows are always real. Real rounds also get the
  // auto-shortened {maplink}.
  const previewExtras = createMemo(() => {
    const e = announcementExtras();
    if (usingSample()) return e;
    const long = buildTargetsMapUrl(previewTargets(), previewGeneration(), announcementOptions().siteUrl, announcementOptions());
    return { ...e, mapLinkUrl: resolveMapLink(long, previewTargets().length) };
  });

  const parts = createMemo(() => {
    const cur = a();
    if (!cur) return [];
    return splitDiscordMessages(renderAnnouncement(previewTargets(), cur, previewGeneration(), previewExtras(), announcementOptions()));
  });

  /** Does the message reference the round end? ({end} is a message-body token.) */
  const usesEnd = () => a()?.template.includes('{end') ?? false;

  const canDelete = () => announcements().length > 1;

  function resetToStock() {
    const cur = a();
    if (!cur) return;
    updateAnnouncement(cur.id, {
      template: DEFAULT_TEMPLATE,
      targetLine: isLine() ? DEFAULT_LINE_TARGET_LINE : DEFAULT_TARGET_LINE,
      resultLine: DEFAULT_RESULT_LINE,
      lineTemplates: {},
    });
  }

  // Toolbar buttons must not steal focus, or the caret we wrap at is lost.
  const keepFocus = (e: MouseEvent) => e.preventDefault();

  /** Discord markdown toolbar — wraps the selection of the last-focused field. */
  const discordToolbar = (
    <div class="flex items-center gap-1">
      <For each={DISCORD_SNIPPETS}>
        {(s) => (
          <button
            class="min-w-[1.75rem] px-1.5 py-0.5 rounded text-[10px] font-mono text-text-secondary
                   border border-white/10 hover:text-text-primary hover:bg-white/5 transition-colors"
            title={s.hint}
            onMouseDown={keepFocus}
            onClick={() => editor?.wrapSelection(s.before, s.after)}
          >
            {s.label}
          </button>
        )}
      </For>
    </div>
  );

  return (
    <Modal isOpen={props.open} onClose={props.onClose} title="Edit announcement" size="lg">
      <Show when={a()}>
        {(ann) => (
          <div class="p-4 md:p-6 space-y-4 max-h-[80vh] overflow-y-auto">
            {/* Name */}
            <div>
              <label class="block text-xs font-medium text-text-secondary mb-1">Name</label>
              <input
                class="w-full sm:w-64 px-3 py-2 bg-bg-tertiary border border-white/10 rounded-lg text-sm
                       text-text-primary focus:outline-none focus:border-accent-blue/50"
                placeholder="e.g. New round, Winner shoutout…"
                value={ann().name}
                onInput={(e) => patch('name', e.currentTarget.value)}
              />
            </div>

            {/* The shared template-editor engine, configured for announcements */}
            <TemplateEditor
              vocab={ANNOUNCEMENT_VOCAB}
              formatsFor={announcementFormats}
              api={(api) => (editor = api)}
              onActiveChip={setActiveChip}
              fields={[
                {
                  id: 'message',
                  label: 'Message',
                  labelHint: 'what gets posted to Discord',
                  labelRight: discordToolbar,
                  value: ann().template,
                  onInput: (v) => patch('template', v),
                  multiline: true,
                  class: 'min-h-[8rem]',
                  placeholder: 'Write your Discord message — click variables below to insert them…',
                },
              ]}
            />

            {/* The selected list variable's OWN line — appears only while its chip
                is focused, edits just that variable's line. Marked as a chip-format
                panel so focusing it keeps the chip selected (doesn't dismiss). */}
            <Show keyed when={activeLineBase()}>
              {(base) => (
                <div data-chip-format-panel class="rounded-lg bg-accent-blue/5 border border-accent-blue/20 p-2.5">
                  <Show
                    when={base === 'targets'}
                    fallback={
                      <TemplateEditor
                        scorer={scorer()}
                        formatsFor={resultFormats()}
                        separators={EXPORT_SEPARATORS}
                        fields={[
                          {
                            id: `line-${base}`,
                            label: `${base === 'podium' ? 'Podium' : 'Results'} line`,
                            labelHint: `repeated for each player in {${base}}`,
                            value: lineValue(base as 'podium' | 'results'),
                            onInput: (v) => setAnnouncementLine(ann().id, base, v),
                            placeholder: 'One line per player — click variables below…',
                            palette: resultVariables(),
                          },
                        ]}
                      />
                    }
                  >
                    <TemplateEditor
                      vocab={ANNOUNCEMENT_VOCAB}
                      formatsFor={announcementFormats}
                      fields={[
                        {
                          id: 'line-targets',
                          label: 'Target line',
                          labelHint: 'repeated for each target in {targets}',
                          value: lineValue('targets'),
                          onInput: (v) => setAnnouncementLine(ann().id, 'targets', v),
                          placeholder: 'One line per target — click variables below…',
                          palette: TARGET_VARIABLES.filter((v) => !v.lineOnly || isLine()),
                        },
                      ]}
                    />
                  </Show>
                </div>
              )}
            </Show>

            {/* Message variable palette — below the box + the focused variable's
                line, so inserting reads top-to-bottom. */}
            <VariablePalette
              palette={paletteOnSite(
                MESSAGE_VARIABLES.filter((v) => !v.hidden && (!v.flag || flagEnabled(v.flag))),
                announcementOptions().siteUrl,
              )}
              onInsert={(t) => editor?.insert('message', t)}
            />

            {/* Round end — the CURRENT round's own end time, feeding {end} */}
            <Show when={usesEnd()}>
              <div class="flex items-center gap-2 flex-wrap">
                <span class="text-xs font-medium text-text-secondary">Round ends</span>
                <input
                  type="datetime-local"
                  class="px-2 py-1 bg-bg-tertiary border border-white/10 rounded-lg text-xs
                         text-text-primary focus:outline-none focus:border-accent-blue/50"
                  disabled={currentRound()?.status === 'locked'}
                  value={currentRound()?.endTime ?? working.message.roundEnd ?? ''}
                  onInput={(e) => {
                    const r = currentRound() ?? ensureFirstRound();
                    if (r) setRoundTimes(r.id, { endTime: e.currentTarget.value });
                  }}
                />
                <span class="text-[11px] text-text-muted">Discord shows {'{end}'} in each reader's own timezone.</span>
              </div>
              <Show when={!(currentRound()?.endTime ?? working.message.roundEnd)}>
                <div class="text-[11px] text-accent-orange">No round end set — {'{end}'} renders blank until you pick a time above.</div>
              </Show>
            </Show>

            {/* Live preview — what Discord shows, or the raw text that gets copied */}
            <div>
              <div class="flex items-center justify-between mb-2">
                <div class="flex items-center gap-2">
                  <div class="text-xs font-medium text-text-secondary">Preview</div>
                  <Show when={usingSample()}>
                    <span class="text-[10px] text-text-muted">sample targets — generate a round to preview the real thing</span>
                  </Show>
                </div>
                <PreviewToggle raw={rawView()} onChange={setRawView} />
              </div>
              <Show when={!rawView()} fallback={<RawPreview parts={parts()} />}>
                <DiscordPreview parts={parts()} />
              </Show>
            </div>

            {/* Footer */}
            <div class="flex items-center justify-between pt-1">
              <div class="flex items-center gap-3">
                <button class="text-[11px] text-text-muted hover:text-text-secondary" onClick={resetToStock}>
                  Reset to stock message
                </button>
                <Show when={canDelete()}>
                  <button
                    class="text-[11px] text-text-muted hover:text-accent-red"
                    onClick={() => {
                      removeAnnouncement(ann().id);
                      props.onClose();
                    }}
                  >
                    Delete announcement
                  </button>
                </Show>
              </div>
              <Button size="sm" onClick={props.onClose}>
                Done
              </Button>
            </div>
          </div>
        )}
      </Show>
    </Modal>
  );
}
