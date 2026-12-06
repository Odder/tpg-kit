import { createEffect, createSignal, onSettled, Show } from 'solid-js';
import { isKnownVariable, describeToken } from '@tpg-kit/format';
import type { ScorerKind } from '@tpg-kit/scoring';

/**
 * A one-line template editor where `{variables}` and `\t` / `\n` escapes render
 * as atomic chips: you can't edit half a token, and Backspace removes the whole
 * chip. Free text between chips types normally. The component is an uncontrolled
 * contenteditable under the hood — it only re-renders from `value` on external
 * changes (presets, inserts) so the caret never jumps while typing.
 */

export interface TokenInputApi {
  insert: (raw: string) => void;
  /** Replace the currently selected chip with `token` (apply a formatter). */
  applyModifier: (token: string) => void;
  /** Wrap the current selection in literal text (markdown formatting). */
  wrapSelection: (before: string, after: string) => void;
}

/**
 * The token language a TokenInput speaks. Defaults to the leaderboard export
 * vocabulary; the announcement editor plugs in its own.
 */
export interface TokenVocabulary {
  isKnown: (name: string) => boolean;
  /** Plain-English tooltip for a known `{token}`. */
  describe: (raw: string) => string;
  /** Whether `\t` / `\n` escapes are part of the language (export templates). */
  escapes: boolean;
}

interface TokenInputProps {
  value: string;
  onInput: (next: string) => void;
  onFocus?: () => void;
  placeholder?: string;
  /** Receives an imperative handle so a toolbar can insert/format at the caret. */
  api?: (api: TokenInputApi) => void;
  /** Reports the raw token of the selected variable chip (null when none). */
  onActiveToken?: (raw: string | null) => void;
  /** Current scoring mode — tunes the plain-English chip tooltips. */
  scorer?: ScorerKind;
  /** Alternate token language (defaults to the export vocabulary). */
  vocab?: TokenVocabulary;
  /** Allow real newlines (Enter inserts one) — for message bodies. */
  multiline?: boolean;
  /** Extra classes on the editable area (e.g. a taller min-height). */
  class?: string;
}

/** A token (`{name}` / `{name:mod}`) or an escape (`\t` `\n` `\\`). */
const CHIP_RE = /\{[a-zA-Z][a-zA-Z0-9]*(?::[^}]*)?\}|\\[tn\\]/g;
/** Tokens only — vocabularies without escape chips (announcements). */
const TOKEN_RE = /\{[a-zA-Z][a-zA-Z0-9]*(?::[^}]*)?\}/g;
const IS_CHIP = /^(?:\{[a-zA-Z][a-zA-Z0-9]*(?::[^}]*)?\}|\\[tn\\])$/;

/** The default (leaderboard-export) token language, tuned by scoring mode. */
export const exportVocabulary = (scorer?: ScorerKind): TokenVocabulary => ({
  isKnown: isKnownVariable,
  describe: (raw) => describeToken(raw, scorer),
  escapes: true,
});

function chipParts(raw: string, vocab: TokenVocabulary): { kind: 'var' | 'unknown' | 'sep'; head: string; tail: string } {
  if (raw[0] === '\\') {
    const c = raw[1];
    return { kind: 'sep', head: c === 't' ? '⇥ Tab' : c === 'n' ? '↵' : '\\', tail: '' };
  }
  const [name, ...mods] = raw.slice(1, -1).split(':');
  return {
    kind: vocab.isKnown(name) ? 'var' : 'unknown',
    head: name,
    tail: mods.length ? `:${mods.join(':')}` : '',
  };
}

function buildChip(raw: string, vocab: TokenVocabulary): HTMLSpanElement {
  const { kind, head, tail } = chipParts(raw, vocab);
  const span = document.createElement('span');
  span.setAttribute('contenteditable', 'false');
  span.dataset.raw = raw;
  // Hovering a chip explains the variable and its modifiers in plain English.
  span.title =
    kind === 'var'
      ? vocab.describe(raw)
      : kind === 'unknown'
        ? 'Unknown variable — it will print literally.'
        : raw === '\\t'
          ? 'Tab character'
          : raw === '\\n'
            ? 'Line break'
            : 'Backslash';
  const color =
    kind === 'var'
      ? 'bg-accent-blue/15 text-accent-blue border-accent-blue/30'
      : kind === 'unknown'
        ? 'bg-accent-orange/15 text-accent-orange border-accent-orange/30'
        : 'bg-white/10 text-text-muted border-white/15';
  span.className = `token-chip inline-block align-baseline rounded px-1.5 mx-px text-[11px] font-mono border cursor-pointer ${color}`;
  if (tail) {
    const h = document.createElement('span');
    h.textContent = head;
    h.className = 'font-semibold';
    const t = document.createElement('span');
    t.textContent = tail;
    t.className = 'opacity-70';
    span.append(h, t);
  } else {
    span.textContent = head;
  }
  return span;
}

/**
 * A zero-width space used purely as a caret anchor. A `contenteditable="false"`
 * chip that begins the content or a line has no editable text before it, so the
 * browser can't place the caret in front of it (you can only get behind it, or
 * on the line above). Seeding an invisible text node before such chips gives the
 * caret somewhere to land. It's stripped back out on serialize, so the template
 * value never sees it.
 */
const ZWSP = '​';

/** Parse a template string into DOM nodes (text nodes + chip spans). */
function buildNodes(value: string, vocab: TokenVocabulary): Node[] {
  const nodes: Node[] = [];
  let last = 0;
  for (const m of value.matchAll(vocab.escapes ? CHIP_RE : TOKEN_RE)) {
    const start = m.index ?? 0;
    if (start > last) nodes.push(document.createTextNode(value.slice(last, start)));
    // Caret anchor before a chip that would otherwise start a line (nothing
    // before it, another chip before it, or the previous text ends in a newline).
    const prev = nodes[nodes.length - 1] as Text | undefined;
    if (!prev || prev.nodeType !== Node.TEXT_NODE) {
      nodes.push(document.createTextNode(ZWSP));
    } else if ((prev.nodeValue ?? '').endsWith('\n')) {
      prev.nodeValue = (prev.nodeValue ?? '') + ZWSP;
    }
    nodes.push(buildChip(m[0], vocab));
    last = start + m[0].length;
  }
  if (last < value.length) nodes.push(document.createTextNode(value.slice(last)));
  return nodes;
}

/** Walk a node's children, reading chips back as their raw token text. */
function serializeNodes(root: Node): string {
  let out = '';
  root.childNodes.forEach((node) => {
    if (node.nodeType === Node.TEXT_NODE) {
      out += node.nodeValue ?? '';
    } else if (node instanceof HTMLElement) {
      // A chip serialises to its exact source; anything else (a stray wrapper
      // from a paste) is unwrapped so its text survives.
      out += node.dataset.raw ?? serializeNodes(node);
    }
  });
  return out;
}

/** Read the template string back out of the DOM (chips -> raw tokens). */
function serialize(root: Node): string {
  // contenteditable likes to insert non-breaking spaces - normalise them; strip
  // the zero-width caret anchors we seed before line-leading chips.
  return serializeNodes(root)
    .replace(/\u00A0/g, ' ')
    .replace(/\u200B/g, '');
}

export function TokenInput(props: TokenInputProps) {
  let el!: HTMLDivElement;
  let lastSerialized = '';
  // Follows the value until the editor says otherwise (render and emit, below).
  const [empty, setEmpty] = createSignal<boolean>(() => props.value === '');
  const vocab = () => props.vocab ?? exportVocabulary(props.scorer);

  /** What the editor draws from, as the effect below last read it: the editor's DOM is outside Solid. */
  const reading = () => ({ value: props.value, vocab: vocab(), multiline: props.multiline, onActiveToken: props.onActiveToken, api: props.api });
  let shown: ReturnType<typeof reading> | null = null;

  function render(next: ReturnType<typeof reading>) {
    const { value } = next;
    const nodes = buildNodes(value, next.vocab);
    // pre-wrap swallows a trailing newline — a <br> keeps the empty last line
    // visible (it serializes back to nothing, so the value is untouched).
    if (next.multiline && value.endsWith('\n')) nodes.push(document.createElement('br'));
    el.replaceChildren(...nodes);
    lastSerialized = value;
    setEmpty(value === '');
    // The previous chip nodes are gone — drop the stale reference.
    activeChip = null;
    next.onActiveToken?.(null);
  }

  // Re-render only when `value` changes from the outside (preset/reset/insert),
  // never on our own echoed input — that's what keeps the caret put.
  createEffect(reading, (next) => {
    shown = next;
    if (next.value !== lastSerialized) render(next);
  });

  function emit() {
    const value = serialize(el);
    lastSerialized = value;
    setEmpty(value === '');
    props.onInput(value);
  }

  function insertNodes(nodes: Node[]) {
    if (nodes.length === 0) return;
    el.focus();
    const sel = window.getSelection();
    let range: Range;
    if (sel && sel.rangeCount > 0 && el.contains(sel.anchorNode)) {
      range = sel.getRangeAt(0);
      range.deleteContents();
    } else {
      range = document.createRange();
      range.selectNodeContents(el);
      range.collapse(false);
    }
    const frag = document.createDocumentFragment();
    const last = nodes[nodes.length - 1];
    for (const node of nodes) frag.appendChild(node);
    range.insertNode(frag);
    range.setStartAfter(last);
    range.collapse(true);
    sel?.removeAllRanges();
    sel?.addRange(range);
    emit();
  }

  // ─── Active chip (the one a formatter would apply to) ───
  let activeChip: HTMLElement | null = null;
  const RING = ['ring-2', 'ring-accent-blue/70'];

  /** Only variable chips (`{…}`), not `\t`/`\n` separators, can be formatted. */
  const isVarChip = (n: Node | null): n is HTMLElement => n instanceof HTMLElement && n.dataset.raw?.[0] === '{';

  function setActiveChip(chip: HTMLElement | null) {
    if (chip === activeChip) return;
    if (activeChip?.isConnected) activeChip.classList.remove(...RING);
    activeChip = chip;
    if (activeChip) activeChip.classList.add(...RING);
    props.onActiveToken?.(chip?.dataset.raw ?? null);
  }

  function placeCaretAfter(node: Node) {
    const sel = window.getSelection();
    const range = document.createRange();
    range.setStartAfter(node);
    range.collapse(true);
    sel?.removeAllRanges();
    sel?.addRange(range);
  }

  /** Recompute the active chip from the caret (chip immediately before it). */
  function syncActiveFromCaret() {
    const sel = window.getSelection();
    if (!sel || sel.rangeCount === 0 || !sel.isCollapsed || !el.contains(sel.anchorNode)) {
      setActiveChip(null);
      return;
    }
    const range = sel.getRangeAt(0);
    const c = range.startContainer;
    let before: Node | null = null;
    if (c === el) before = el.childNodes[range.startOffset - 1] ?? null;
    else if (c.nodeType === Node.TEXT_NODE && range.startOffset === 0) before = c.previousSibling;
    setActiveChip(isVarChip(before) ? before : null);
  }

  function insert(raw: string) {
    const node = IS_CHIP.test(raw) && (vocab().escapes || raw[0] === '{') ? buildChip(raw, vocab()) : document.createTextNode(raw);
    insertNodes([node]);
    setActiveChip(isVarChip(node) ? node : null);
  }

  /** Wrap the selection in literal text (e.g. markdown **bold**); no selection wraps a stub. */
  function wrapSelection(before: string, after: string) {
    el.focus();
    const sel = window.getSelection();
    const hasSelection = !!sel && sel.rangeCount > 0 && !sel.isCollapsed && el.contains(sel.anchorNode);
    const inner = hasSelection ? serialize(sel!.getRangeAt(0).cloneContents()) : 'text';
    // insertNodes replaces the selected range, so wrapping = re-inserting.
    insertNodes(buildNodes(before + inner + after, vocab()));
  }

  /** Replace the active chip with a fully-formed token (the chosen formatter). */
  function applyModifier(token: string) {
    if (!activeChip?.isConnected) return;
    const chip = buildChip(token, vocab());
    activeChip.replaceWith(chip);
    activeChip = null;
    setActiveChip(chip);
    placeCaretAfter(chip);
    el.focus();
    emit();
  }

  function onClick(e: MouseEvent) {
    const chip = (e.target as HTMLElement).closest('.token-chip') as HTMLElement | null;
    if (chip && el.contains(chip) && isVarChip(chip)) {
      el.focus();
      placeCaretAfter(chip);
      setActiveChip(chip);
    } else {
      syncActiveFromCaret();
    }
  }

  // Once the page has settled (the effect above has run by then): the first full draw, and the
  // editor's handle for whoever asked for one.
  onSettled(() => {
    if (!shown) return;
    render(shown);
    shown.api?.({ insert, applyModifier, wrapSelection });
  });

  function onKeyDown(e: KeyboardEvent) {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    // Multiline mode: Enter types a real newline; otherwise it's a single line.
    if (props.multiline) insert('\n');
  }

  function onPaste(e: ClipboardEvent) {
    e.preventDefault();
    const text = e.clipboardData?.getData('text/plain') ?? '';
    if (!text) return;
    // Single-line: normalise real tabs/newlines from spreadsheet copies into
    // `\t` escapes / spaces. Multiline keeps newlines as typed. Either way the
    // paste is parsed so any {tokens} become chips at once.
    const normalized = props.multiline ? text.replace(/\r\n?/g, '\n') : text.replace(/\t/g, '\\t').replace(/\r?\n/g, ' ');
    insertNodes(buildNodes(normalized, vocab()));
  }

  /** Copy/cut the raw template text for the selection — chips → their tokens. */
  function writeSelection(e: ClipboardEvent): boolean {
    const sel = window.getSelection();
    if (!sel || sel.rangeCount === 0 || sel.isCollapsed) return false;
    const raw = serialize(sel.getRangeAt(0).cloneContents());
    e.clipboardData?.setData('text/plain', raw);
    e.preventDefault();
    return true;
  }

  function onCopy(e: ClipboardEvent) {
    writeSelection(e);
  }

  function onCut(e: ClipboardEvent) {
    if (writeSelection(e)) {
      window.getSelection()?.getRangeAt(0).deleteContents();
      emit();
    }
  }

  function onBlur(e: FocusEvent) {
    // Crystallise any hand-typed or pasted tokens into chips on the way out.
    const value = serialize(el);
    if (value !== props.value) props.onInput(value);
    // Keep the selected chip (and the format panel) alive when focus moves into
    // the chip's format controls — their inputs edit that chip, then hand focus
    // back. Re-rendering here would clear the active chip and close the panel.
    const to = e.relatedTarget as HTMLElement | null;
    if (to?.closest('[data-chip-format-panel]')) return;
    render({ ...reading(), value });
  }

  return (
    <div class="relative">
      <div
        ref={el}
        contenteditable
        spellcheck="false"
        class={`min-h-[38px] w-full px-3 py-2 bg-bg-tertiary border border-white/10 rounded-lg
               text-xs font-mono text-text-primary leading-7 whitespace-pre-wrap break-words
               focus:outline-none focus:border-accent-blue/50 ${props.class ?? ''}`}
        onInput={emit}
        onKeyDown={onKeyDown}
        onKeyUp={syncActiveFromCaret}
        onClick={onClick}
        onPaste={onPaste}
        onCopy={onCopy}
        onCut={onCut}
        onBlur={onBlur}
        onFocus={() => props.onFocus?.()}
      />
      <Show when={empty() && props.placeholder}>
        <span class="pointer-events-none absolute left-3 top-2 text-xs text-text-muted leading-7">{props.placeholder}</span>
      </Show>
    </div>
  );
}
