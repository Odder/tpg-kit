import type { JSX } from '@solidjs/web';
import { createEffect, createMemo, createSignal, For, Show } from 'solid-js';
import { TokenInput, exportVocabulary, type TokenInputApi, type TokenVocabulary } from './TokenInput';
import type { ScorerKind } from '@tpg-kit/scoring';

/**
 * The shared template-editor engine behind the CSV export modal and the
 * announcement modal: chip-based fields, click-to-insert variable palettes,
 * and the click-a-chip contextual format panel. The two pages differ only in
 * configuration — their fields, token vocabulary, palettes and format groups.
 */

export interface PaletteVariable {
  token: string;
  label: string;
  hint: string;
  /** Optional grouping heading — consecutive vars sharing one render together. */
  group?: string;
}

/** Bucket a palette into ordered groups (first-seen order); no groups → one unnamed bucket. */
function groupPalette(palette: PaletteVariable[]): { name?: string; items: PaletteVariable[] }[] {
  const out: { name?: string; items: PaletteVariable[] }[] = [];
  for (const v of palette) {
    const last = out[out.length - 1];
    if (last && last.name === v.group) last.items.push(v);
    else out.push({ name: v.group, items: [v] });
  }
  return out;
}

/**
 * A click-to-insert variable palette, grouped by intent. Standalone so a page
 * can place it wherever reads best (the announcement editor slots it between the
 * message box and — via `TemplateEditor` — reuses it for per-field palettes).
 */
export function VariablePalette(props: { palette: PaletteVariable[]; onInsert: (token: string) => void }) {
  // Palette buttons must not steal focus, or the caret we insert at is lost.
  const keepFocus = (e: MouseEvent) => e.preventDefault();
  return (
    <div class="space-y-1.5">
      <For each={groupPalette(props.palette)}>
        {group => (
          <div class="flex flex-wrap items-center gap-1.5">
            <Show when={group.name}>
              <span class="text-[10px] uppercase tracking-wide text-text-muted min-w-[4.5rem] shrink-0">
                {group.name}
              </span>
            </Show>
            <For each={group.items}>
              {v => (
                <button
                  class="px-2 py-1 rounded-md text-[11px] font-mono bg-bg-tertiary border border-white/10
                         text-text-primary hover:border-accent-blue/50 hover:bg-accent-blue/10 transition-colors"
                  title={v.hint}
                  onMouseDown={keepFocus}
                  onClick={() => props.onInsert(v.token)}
                >
                  {v.label}
                </button>
              )}
            </For>
          </div>
        )}
      </For>
    </div>
  );
}

export interface ChipFormatOption {
  value: string;
  label: string;
}

/** A free-text/numeric control for a chip's argument — e.g. the N in
 *  {results:top:N}, which presets alone can't express. */
export interface ChipFormatField {
  placeholder?: string;
  /** The token's current value for this field ('' when unset). */
  active: (token: string) => string;
  /** The token rewritten with the typed value. */
  apply: (token: string, value: string) => string;
}

/** A two-field numeric range — the A-B in {results:places:A-B}, which a single
 *  number input can't hold (you can't type "2-5" into type="number"). */
export interface ChipFormatRange {
  fromPlaceholder?: string;
  toPlaceholder?: string;
  /** The token's current [from, to] bounds ('' when a bound is unset). */
  active: (token: string) => [string, string];
  /** The token rewritten with the typed bounds (either may be ''). */
  apply: (token: string, from: string, to: string) => string;
}

/**
 * One either/or group of format choices for a selected chip. Options within a
 * group are exclusive; groups combine (the export editor's unit × decimals). A
 * group may also (or instead) carry an `input` for a typed value.
 */
export interface ChipFormatGroup {
  /** Row label ("Unit"); omit when the variable has a single unnamed group. */
  name?: string;
  options: ChipFormatOption[];
  /** The group's current selection for this token. */
  active?: (token: string) => string;
  /** The token rewritten with the chosen option. */
  apply?: (token: string, value: string) => string;
  /** Optional typed input (e.g. an amount), rendered after the option chips. */
  input?: ChipFormatField;
  /** Optional two-field range (e.g. places A-B), rendered after the option chips. */
  range?: ChipFormatRange;
}

export interface TemplateField {
  id: string;
  label: string;
  /** Muted explainer after the label. */
  labelHint?: string;
  /** Extra content on the right of the label row (e.g. a formatting toolbar). */
  labelRight?: JSX.Element;
  value: string;
  onInput: (next: string) => void;
  placeholder?: string;
  multiline?: boolean;
  class?: string;
  /** Palette rendered under this field. Omit when using the shared `variables`. */
  palette?: PaletteVariable[];
}

export interface TemplateEditorApi {
  /** Insert raw text / a token at a field's caret. */
  insert: (fieldId: string, raw: string) => void;
  /** Wrap the last-focused field's selection in literal text (markdown). */
  wrapSelection: (before: string, after: string) => void;
  /** The last-focused field id. */
  activeField: () => string;
}

interface TemplateEditorProps {
  fields: TemplateField[];
  /** Token language; defaults to the export vocabulary (tuned by `scorer`). */
  vocab?: TokenVocabulary;
  scorer?: ScorerKind;
  /** Format groups for a selected chip — powers the click-a-chip panel. */
  formatsFor?: (token: string) => ChipFormatGroup[] | null;
  /** Shared palette shown under all fields (inserts into the last-focused one). */
  variables?: PaletteVariable[];
  /** Extra shared-palette row (the export `\t`/`\n` separators). */
  separators?: { token: string; label: string }[];
  api?: (api: TemplateEditorApi) => void;
  /** Reports the currently-selected variable chip (null when none) — lets a
   *  parent show controls scoped to that variable. */
  onActiveChip?: (raw: string | null) => void;
}

/** "{end:date}" → "end". */
function tokenName(raw: string): string {
  return raw.slice(1).split(/[:}]/)[0];
}

const TOKEN_SCAN = /\{([a-zA-Z][a-zA-Z0-9]*)(?::[^}]*)?\}/g;

export function TemplateEditor(props: TemplateEditorProps) {
  const apis = new Map<string, TokenInputApi>();
  // The first field until one is focused. Through a memo of its id: the fields are a new list at
  // every keystroke, and only another first field starts this over.
  const firstField = createMemo(() => props.fields[0]?.id ?? '');
  const [active, setActive] = createSignal<string>(() => firstField());
  // The selected variable chip and which field it lives in — the format panel
  // renders directly under that field.
  const [activeToken, setActiveToken] = createSignal<string | null>(null);
  const [activeTokenField, setActiveTokenField] = createSignal('');
  // The same, kept plainly: a field reports its chip while it draws (an effect's second half),
  // where the signal isn't read.
  let tokenField = '';

  // Toolbar/palette buttons must not steal focus, or the caret is lost.
  const keepFocus = (e: MouseEvent) => e.preventDefault();

  const vocab = () => props.vocab ?? exportVocabulary(props.scorer);

  const onToken = (fieldId: string) => (raw: string | null) => {
    if (raw !== null) {
      setActiveToken(raw);
      tokenField = fieldId;
      setActiveTokenField(fieldId);
    } else if (tokenField === fieldId) {
      setActiveToken(null);
    }
  };

  function insert(fieldId: string, raw: string) {
    apis.get(fieldId)?.insert(raw);
    setActive(fieldId);
  }

  props.api?.({
    insert,
    wrapSelection: (before, after) => apis.get(active())?.wrapSelection(before, after),
    activeField: active,
  });

  createEffect(
    () => [activeToken(), props.onActiveChip] as const,
    ([raw, report]) => {
      report?.(raw);
    },
  );

  /** Format groups of the selected chip (null → no panel). */
  const activeGroups = createMemo(() => {
    const raw = activeToken();
    if (!raw || !props.formatsFor) return null;
    const groups = props.formatsFor(raw);
    return groups && groups.length > 0 ? groups : null;
  });

  function applyFormat(group: ChipFormatGroup, value: string) {
    const raw = activeToken();
    if (!raw || !group.apply) return;
    apis.get(activeTokenField())?.applyModifier(group.apply(raw, value));
  }

  function applyInput(group: ChipFormatGroup, value: string) {
    const raw = activeToken();
    if (!raw || !group.input) return;
    apis.get(activeTokenField())?.applyModifier(group.input.apply(raw, value));
  }

  function applyRange(group: ChipFormatGroup, from: string, to: string) {
    const raw = activeToken();
    if (!raw || !group.range) return;
    apis.get(activeTokenField())?.applyModifier(group.range.apply(raw, from, to));
  }

  /** Tokens in any field that the vocabulary doesn't know (they print literally). */
  const unknown = createMemo(() => {
    const v = vocab();
    const out = new Set<string>();
    for (const field of props.fields) {
      for (const m of field.value.matchAll(TOKEN_SCAN)) {
        if (!v.isKnown(m[1])) out.add(m[0]);
      }
    }
    return [...out];
  });

  const paletteButton = (fieldId: () => string, v: PaletteVariable) => (
    <button
      class="px-2 py-1 rounded-md text-[11px] font-mono bg-bg-tertiary border border-white/10
             text-text-primary hover:border-accent-blue/50 hover:bg-accent-blue/10 transition-colors"
      title={v.hint}
      onMouseDown={keepFocus}
      onClick={() => insert(fieldId(), v.token)}
    >
      {v.label}
    </button>
  );

  return (
    <div class="space-y-3">
      <For keyed={false} each={props.fields}>
        {field => (
          <div class="space-y-1.5">
            <div class="flex items-center justify-between">
              <label class="text-xs font-medium text-text-secondary">
                {field().label}
                <Show when={field().labelHint}>
                  <span class="text-text-muted"> — {field().labelHint}</span>
                </Show>
              </label>
              {field().labelRight}
            </div>
            <TokenInput
              value={field().value}
              vocab={vocab()}
              multiline={field().multiline}
              class={field().class}
              placeholder={field().placeholder}
              api={a => apis.set(field().id, a)}
              onFocus={() => setActive(field().id)}
              onActiveToken={onToken(field().id)}
              onInput={v => field().onInput(v)}
            />

            {/* Click-a-chip format panel — right under the chip's own field */}
            <Show when={activeTokenField() === field().id && activeGroups()}>
              {groups => (
                <div
                  data-chip-format-panel
                  class="space-y-1.5 px-2 py-1.5 rounded-lg bg-accent-blue/5 border border-accent-blue/20"
                >
                  <span class="text-[11px] text-text-muted">
                    Format{' '}
                    <span class="font-mono text-accent-blue">{tokenName(activeToken()!)}</span>:
                  </span>
                  <For each={groups()}>
                    {group => (
                      <div class="flex items-center gap-1.5 flex-wrap">
                        <Show when={group.name}>
                          <span class="text-[10px] text-text-muted min-w-[3.75rem] shrink-0">
                            {group.name}
                          </span>
                        </Show>
                        <For each={group.options}>
                          {opt => (
                            <button
                              class={`px-1.5 py-0.5 rounded text-[10px] font-mono border transition-colors ${
                                group.active?.(activeToken() ?? '') === opt.value
                                  ? 'border-accent-blue/60 bg-accent-blue/15 text-text-primary'
                                  : 'border-white/10 text-text-secondary hover:text-text-primary hover:bg-white/5'
                              }`}
                              onMouseDown={keepFocus}
                              onClick={() => applyFormat(group, opt.value)}
                            >
                              {opt.label}
                            </button>
                          )}
                        </For>
                        <Show when={group.input}>
                          {input => (
                            <input
                              type="number"
                              min="1"
                              step="1"
                              inputmode="numeric"
                              placeholder={input().placeholder}
                              value={input().active(activeToken() ?? '')}
                              class="w-20 px-1.5 py-0.5 rounded text-[10px] font-mono bg-bg-tertiary
                                     border border-white/10 text-text-primary focus:outline-none
                                     focus:border-accent-blue/50"
                              onChange={e => applyInput(group, e.currentTarget.value)}
                              onKeyDown={e => {
                                if (e.key === 'Enter') { e.preventDefault(); applyInput(group, e.currentTarget.value); }
                              }}
                            />
                          )}
                        </Show>
                        <Show when={group.range}>
                          {range => {
                            const bounds = () => range().active(activeToken() ?? '');
                            const rangeInput = (which: 0 | 1, placeholder?: string) => (
                              <input
                                type="number"
                                min="1"
                                step="1"
                                inputmode="numeric"
                                placeholder={placeholder}
                                value={bounds()[which]}
                                class="w-16 px-1.5 py-0.5 rounded text-[10px] font-mono bg-bg-tertiary
                                       border border-white/10 text-text-primary focus:outline-none
                                       focus:border-accent-blue/50"
                                onChange={e => {
                                  const [from, to] = bounds();
                                  applyRange(group, which === 0 ? e.currentTarget.value : from, which === 1 ? e.currentTarget.value : to);
                                }}
                                onKeyDown={e => {
                                  if (e.key !== 'Enter') return;
                                  e.preventDefault();
                                  const [from, to] = bounds();
                                  applyRange(group, which === 0 ? e.currentTarget.value : from, which === 1 ? e.currentTarget.value : to);
                                }}
                              />
                            );
                            return (
                              <div class="flex items-center gap-1">
                                {rangeInput(0, range().fromPlaceholder)}
                                <span class="text-[10px] text-text-muted">–</span>
                                {rangeInput(1, range().toPlaceholder)}
                              </div>
                            );
                          }}
                        </Show>
                      </div>
                    )}
                  </For>
                </div>
              )}
            </Show>

            {/* Per-field palette, grouped by intent */}
            <Show when={field().palette}>
              <VariablePalette palette={field().palette!} onInsert={t => insert(field().id, t)} />
            </Show>
          </div>
        )}
      </For>

      {/* Shared palette — inserts into whichever field was focused last */}
      <Show when={props.variables?.length}>
        <div>
          <div class="text-xs font-medium text-text-secondary mb-2">
            Insert a variable <span class="text-text-muted">(into the {active()} field)</span>
          </div>
          <div class="flex flex-wrap gap-1.5">
            <For each={props.variables}>{v => paletteButton(active, v)}</For>
          </div>
          <Show when={props.separators?.length}>
            <div class="mt-2 flex items-center gap-1.5 flex-wrap">
              <span class="text-[11px] text-text-muted">Separators:</span>
              <For each={props.separators}>
                {s => (
                  <button
                    class="px-1.5 py-0.5 rounded text-[10px] font-mono text-text-secondary
                           border border-white/10 hover:text-text-primary hover:bg-white/5 transition-colors"
                    title={`Insert ${s.label.toLowerCase()}`}
                    onMouseDown={keepFocus}
                    onClick={() => insert(active(), s.token)}
                  >
                    {s.label}
                  </button>
                )}
              </For>
            </div>
          </Show>
        </div>
      </Show>

      {/* Unknown-token warning */}
      <Show when={unknown().length > 0}>
        <div class="text-[11px] text-accent-orange">
          Unknown variable{unknown().length > 1 ? 's' : ''}: {unknown().join(', ')} — these print
          literally.
        </div>
      </Show>
    </div>
  );
}
