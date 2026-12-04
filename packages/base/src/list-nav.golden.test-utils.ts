// The golden script for the list keyboard model (list-nav.ts), and how it's pinned. The digests in
// list-nav.test.ts are a recording of this same script run through four reference handleKeyDown
// functions: SmartInput's and TargetCard's for SMART_INPUT_KEYS, DataSourcePicker's and
// UserSearch's for PICKER_KEYS. There, each key went
// to both handlers of its variant, over stand-ins for their signals and rows, and what they did
// was read back as an action: preventDefault() and nothing else `none`, nothing at all `ignore`,
// closing the dropdown `close`, setting the highlight `move`, running a row (DataSourcePicker's
// upload row being the last of `count`) `run`. The two handlers agreed on every state, TargetCard
// both as closed and as open on its round view. So a passing test says: every key, in every
// state, asks for what the reference handlers did, and calls preventDefault() where they did.
//
// A section's golden is its line count and the SHA-256 of its text, written with the letters a-p
// for the hex digits 0-f. This file imports types only, so the harness can run it as it is.

import { createHash } from 'node:crypto';
import type { ListKeyAction, ListKeyRules, ListKeyState } from './list-nav';

/** What the script calls: list-nav.ts, or a reference implementation in the same shape. */
export interface ListNavApi {
  listKey(key: string, state: ListKeyState, rules: ListKeyRules): ListKeyAction;
  SMART_INPUT_KEYS: ListKeyRules;
  PICKER_KEYS: ListKeyRules;
}

const letters = (hex: string) => hex.replace(/[0-9a-f]/g, (c) => 'abcdefghijklmnop'[Number.parseInt(c, 16)]);

/** An action as text: its kind, then its number (`Object.is` exact). */
function actionText(a: ListKeyAction): string {
  if (a.kind === 'move') return `move ${Object.is(a.highlight, -0) ? '-0' : a.highlight}`;
  if (a.kind === 'run') return `run ${Object.is(a.index, -0) ? '-0' : a.index}`;
  return a.kind;
}

/** Every key the handlers name, their neighbours, and keys that are close but not theirs. */
export const KEYS = [
  'ArrowDown',
  'ArrowUp',
  'Enter',
  'Escape',
  'Tab',
  'a',
  ' ',
  'Home',
  'End',
  'PageDown',
  'ArrowLeft',
  'Backspace',
  'escape',
  'Esc',
  'Down',
  '',
];

/**
 * Each variant over every key, closed and open, 0 to 6 rows, a highlight from -2 to 3 past the
 * end, with and without text: one line per state.
 */
export function runListNavScript(api: ListNavApi): Record<string, [number, string]> {
  const out: Record<string, [number, string]> = {};
  for (const [name, rules] of [
    ['smart', api.SMART_INPUT_KEYS],
    ['picker', api.PICKER_KEYS],
  ] as const) {
    const hash = createHash('sha256');
    let lines = 0;
    for (const key of KEYS) {
      for (const open of [false, true]) {
        for (let count = 0; count <= 6; count++) {
          for (let highlight = -2; highlight <= count + 2; highlight++) {
            for (const hasText of [false, true]) {
              const action = api.listKey(key, { open, highlight, count, hasText }, rules);
              hash.update(`${JSON.stringify(key)} ${open} ${count} ${highlight} ${hasText}: ${actionText(action)}\n`);
              lines++;
            }
          }
        }
      }
    }
    out[name] = [lines, letters(hash.digest('hex'))];
  }
  return out;
}
