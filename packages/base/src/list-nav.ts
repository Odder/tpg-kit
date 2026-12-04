// The keyboard model of a dropdown list: what a key press does to the highlighted row.
// SmartInput, TargetCard, DataSourcePicker and UserSearch each had this switch in their
// handleKeyDown, in two variants. The reducer says what the key means; the component keeps its
// signals, calls `preventDefault()` for every action but `ignore`, and does the rest itself
// (closing its dropdown, running the row, TargetCard's extra Escape steps).

/** What a key press asks of the list. Every action but `ignore` calls for `preventDefault()`. */
export type ListKeyAction =
  /** Not the list's key: leave the event alone. */
  | { kind: 'ignore' }
  /** Close the list, and clear the highlight. */
  | { kind: 'close' }
  /** Highlight this row. */
  | { kind: 'move'; highlight: number }
  /** Run the row at this index. */
  | { kind: 'run'; index: number }
  /** The list's key, with nothing to do (Enter with no row to run). */
  | { kind: 'none' };

/** The list as the key finds it. */
export interface ListKeyState {
  /** Whether the list is open (TargetCard: open and on its main view). */
  open: boolean;
  /** The highlighted row, -1 for none. It may be past the end when the rows shrank under it. */
  highlight: number;
  /** How many rows there are. DataSourcePicker counts its pinned upload row, the last one. */
  count: number;
  /** Whether the field holds text (`rawText().trim()` isn't empty). Read under `enterRunsFirst` only. */
  hasText?: boolean;
}

/** Where the two variants differ. */
export interface ListKeyRules {
  /** Escape closes the list even when it's closed. Otherwise Escape is only the list's while it's open. */
  readonly escapeWhenClosed: boolean;
  /** Enter with no highlight runs the first row when the field holds text. Otherwise it needs a highlight. */
  readonly enterRunsFirst: boolean;
}

/** SmartInput and TargetCard: Escape always closes, and Enter runs the first row for typed text. */
export const SMART_INPUT_KEYS: ListKeyRules = { escapeWhenClosed: true, enterRunsFirst: true };

/** DataSourcePicker and UserSearch: the list's keys only while it's open, and Enter only on a highlight. */
export const PICKER_KEYS: ListKeyRules = { escapeWhenClosed: false, enterRunsFirst: false };

/**
 * What `key` (a `KeyboardEvent.key`) does to the list. ArrowDown moves the highlight to
 * `min(highlight + 1, count - 1)` and ArrowUp to `max(highlight - 1, 0)`, so ArrowDown on an
 * empty list leaves -1 and ArrowUp from -1 lands on the first row. Enter runs the highlighted
 * row while there is one at that index, and `none` otherwise.
 */
export function listKey(key: string, state: ListKeyState, rules: ListKeyRules): ListKeyAction {
  if (rules.escapeWhenClosed && key === 'Escape') return { kind: 'close' };
  if (!state.open) return { kind: 'ignore' };
  switch (key) {
    case 'ArrowDown':
      return { kind: 'move', highlight: Math.min(state.highlight + 1, state.count - 1) };
    case 'ArrowUp':
      return { kind: 'move', highlight: Math.max(state.highlight - 1, 0) };
    case 'Enter': {
      const idx = state.highlight;
      const index = idx >= 0 ? idx : rules.enterRunsFirst && state.hasText ? 0 : -1;
      return index >= 0 && index < state.count ? { kind: 'run', index } : { kind: 'none' };
    }
    case 'Escape':
      return { kind: 'close' };
  }
  return { kind: 'ignore' };
}
