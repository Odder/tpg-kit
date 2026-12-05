// The board's and the Games pages' player picker (D59). Its keys are @tpg-kit/base's listKey with
// PICKER_KEYS, and the comment's example name is a synthetic one (D24).
//
// Searchable player picker for the Players / Head-to-head tabs.
//
// Replaces a bare <select> in arbitrary order: you can scroll the list (sorted
// alphabetically by romanized name) OR type to filter. Typing "lisa" finds
// the Cyrillic "Лиса" (see translit.ts) so non-Latin names are reachable from a
// Latin keyboard. Keyboard: ↑/↓ move, Enter picks, Esc closes.

import { createMemo, createSignal, For, onSettled, Show } from 'solid-js';
import { listKey, PICKER_KEYS } from '@tpg-kit/base';
import { compareNames, nameMatches } from '@tpg-kit/board';
import { FlagName } from '@tpg-kit/ui';

export interface ComboOption {
  key: string;
  label: string;
  /** Small trailing note, e.g. "#3" seed or "(out)". */
  hint?: string;
  /** Other names the search should find this option by (a Discord display name). */
  aliases?: string[];
}

export function PlayerCombobox(props: {
  options: ComboOption[];
  value: string;
  onChange: (key: string) => void;
  /** Trigger text colour (Head-to-head tints each side). */
  color?: string;
  /** Bigger trigger for the Head-to-head layout. */
  large?: boolean;
  ariaLabel?: string;
}) {
  const [open, setOpen] = createSignal(false);
  const [query, setQuery] = createSignal('');
  const [hi, setHi] = createSignal(0);
  let rootEl!: HTMLDivElement;
  let inputEl: HTMLInputElement | undefined;

  const sorted = createMemo(() => [...props.options].sort((a, b) => compareNames(a.label, b.label)));
  const filtered = createMemo(() => {
    const q = query();
    return q ? sorted().filter((o) => nameMatches(o.label, q) || !!o.aliases?.some((a) => nameMatches(a, q))) : sorted();
  });
  const selectedLabel = () => props.options.find((o) => o.key === props.value)?.label ?? '';

  function openList() {
    // The query is cleared in this same write, so the list is the whole sorted one.
    setQuery('');
    setHi(
      Math.max(
        0,
        sorted().findIndex((o) => o.key === props.value),
      ),
    );
    setOpen(true);
    queueMicrotask(() => inputEl?.focus());
  }
  function close() {
    setOpen(false);
    setQuery('');
  }
  function choose(key: string) {
    props.onChange(key);
    close();
  }

  function onKeyDown(e: KeyboardEvent) {
    const list = filtered();
    const action = listKey(e.key, { open: open(), highlight: hi(), count: list.length }, PICKER_KEYS);
    if (action.kind === 'ignore') return;
    e.preventDefault();
    if (action.kind === 'move') {
      setHi(action.highlight);
      scrollHi();
    } else if (action.kind === 'run') choose(list[action.index].key);
    else if (action.kind === 'close') close();
  }
  function scrollHi() {
    queueMicrotask(() => rootEl?.querySelector('.lb-combo-opt-hi')?.scrollIntoView({ block: 'nearest' }));
  }

  const onDocClick = (e: MouseEvent) => {
    if (rootEl && !rootEl.contains(e.target as Node)) close();
  };
  onSettled(() => {
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  });

  return (
    <div class={['lb-combo', { 'lb-combo-lg': props.large }]} ref={rootEl}>
      <button
        type="button"
        class="lb-combo-trigger"
        style={{ color: props.color }}
        aria-label={props.ariaLabel}
        onClick={() => (open() ? close() : openList())}
      >
        <Show when={selectedLabel()} fallback={<span class="truncate">Select…</span>}>
          <FlagName class="truncate" text={selectedLabel()} />
        </Show>
        <svg class="lb-combo-caret" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24">
          <path d="M6 9l6 6 6-6" />
        </svg>
      </button>

      <Show when={open()}>
        <div class="lb-combo-panel">
          <input
            ref={inputEl}
            class="lb-combo-search"
            placeholder="Type a name…"
            value={query()}
            onInput={(e) => {
              setQuery(e.currentTarget.value);
              setHi(0);
            }}
            onKeyDown={onKeyDown}
          />
          <div class="lb-combo-list">
            <For each={filtered()}>
              {(o, i) => (
                <button
                  type="button"
                  class={['lb-combo-opt', { 'lb-combo-opt-hi': i() === hi(), 'lb-combo-opt-on': o.key === props.value }]}
                  onMouseEnter={() => setHi(i())}
                  onClick={() => choose(o.key)}
                >
                  <FlagName class="truncate" text={o.label} />
                  <Show when={o.hint}>
                    <span class="lb-combo-hint">{o.hint}</span>
                  </Show>
                </button>
              )}
            </For>
            <Show when={filtered().length === 0}>
              <div class="lb-combo-empty">No players match “{query()}”.</div>
            </Show>
          </div>
        </div>
      </Show>
    </div>
  );
}
