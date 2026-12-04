import { describe, expect, it } from 'vitest';
import { type ListKeyState, listKey, PICKER_KEYS, SMART_INPUT_KEYS } from './list-nav';
import { runListNavScript } from './list-nav.golden.test-utils';

// Recorded from four reference handlers (list-nav.golden.test-utils.ts says how).
const GOLDEN = {
  smart: [3584, 'cibgleefieplocplhoafkckohlflnaohgpjlmcfdgibjndmpdndemhccaeblpblj'],
  picker: [3584, 'helhcnphajegoinmdhoeganbhaaoegbacfonaafcgdplbhhacgceeopfmileopan'],
};

const open = (highlight: number, count: number, hasText = false): ListKeyState => ({ open: true, highlight, count, hasText });
const closed: ListKeyState = { open: false, highlight: 2, count: 5, hasText: true };

describe('listKey', () => {
  it('closes on Escape: SmartInput even when closed, a picker only while open', () => {
    expect(listKey('Escape', closed, SMART_INPUT_KEYS)).toEqual({ kind: 'close' });
    expect(listKey('Escape', closed, PICKER_KEYS)).toEqual({ kind: 'ignore' });
    expect(listKey('Escape', open(1, 3), SMART_INPUT_KEYS)).toEqual({ kind: 'close' });
    expect(listKey('Escape', open(1, 3), PICKER_KEYS)).toEqual({ kind: 'close' });
  });

  it('leaves every key but Escape alone while closed', () => {
    for (const key of ['ArrowDown', 'ArrowUp', 'Enter', 'Tab', 'a']) {
      expect(listKey(key, closed, SMART_INPUT_KEYS)).toEqual({ kind: 'ignore' });
      expect(listKey(key, closed, PICKER_KEYS)).toEqual({ kind: 'ignore' });
    }
  });

  it('leaves other keys alone while open, matching key names exactly', () => {
    for (const key of ['Tab', 'a', ' ', 'Home', 'escape', 'Esc', 'Down', '']) {
      expect(listKey(key, open(0, 3, true), SMART_INPUT_KEYS)).toEqual({ kind: 'ignore' });
      expect(listKey(key, open(0, 3, true), PICKER_KEYS)).toEqual({ kind: 'ignore' });
    }
  });

  it('moves down to the last row and no further', () => {
    for (const rules of [SMART_INPUT_KEYS, PICKER_KEYS]) {
      expect(listKey('ArrowDown', open(-1, 3), rules)).toEqual({ kind: 'move', highlight: 0 });
      expect(listKey('ArrowDown', open(1, 3), rules)).toEqual({ kind: 'move', highlight: 2 });
      expect(listKey('ArrowDown', open(2, 3), rules)).toEqual({ kind: 'move', highlight: 2 });
      // A highlight left past the end (the rows shrank) comes back to the last row.
      expect(listKey('ArrowDown', open(6, 3), rules)).toEqual({ kind: 'move', highlight: 2 });
      // An empty list keeps no highlight.
      expect(listKey('ArrowDown', open(-1, 0), rules)).toEqual({ kind: 'move', highlight: -1 });
    }
  });

  it('moves up to the first row, from no highlight too, and a step at a time from past the end', () => {
    for (const rules of [SMART_INPUT_KEYS, PICKER_KEYS]) {
      expect(listKey('ArrowUp', open(-1, 3), rules)).toEqual({ kind: 'move', highlight: 0 });
      expect(listKey('ArrowUp', open(0, 3), rules)).toEqual({ kind: 'move', highlight: 0 });
      expect(listKey('ArrowUp', open(2, 3), rules)).toEqual({ kind: 'move', highlight: 1 });
      expect(listKey('ArrowUp', open(6, 3), rules)).toEqual({ kind: 'move', highlight: 5 });
      // Even on an empty list (DataSourcePicker's upload row is row 0 of a list of 1).
      expect(listKey('ArrowUp', open(-1, 0), rules)).toEqual({ kind: 'move', highlight: 0 });
    }
  });

  it('runs the highlighted row on Enter, and nothing past the end', () => {
    for (const rules of [SMART_INPUT_KEYS, PICKER_KEYS]) {
      expect(listKey('Enter', open(0, 3), rules)).toEqual({ kind: 'run', index: 0 });
      expect(listKey('Enter', open(2, 3, true), rules)).toEqual({ kind: 'run', index: 2 });
      expect(listKey('Enter', open(3, 3, true), rules)).toEqual({ kind: 'none' });
    }
  });

  it('runs the first row on Enter with no highlight only for SmartInput, and only with text', () => {
    expect(listKey('Enter', open(-1, 3, true), SMART_INPUT_KEYS)).toEqual({ kind: 'run', index: 0 });
    expect(listKey('Enter', open(-1, 3, false), SMART_INPUT_KEYS)).toEqual({ kind: 'none' });
    expect(listKey('Enter', { open: true, highlight: -1, count: 3 }, SMART_INPUT_KEYS)).toEqual({ kind: 'none' });
    expect(listKey('Enter', open(-1, 0, true), SMART_INPUT_KEYS)).toEqual({ kind: 'none' });
    expect(listKey('Enter', open(-1, 3, true), PICKER_KEYS)).toEqual({ kind: 'none' });
  });
});

describe('listKey against the recorded handlers', () => {
  it('gives every key, in every state, the action the recorded handlers took', () => {
    expect(runListNavScript({ listKey, SMART_INPUT_KEYS, PICKER_KEYS })).toEqual(GOLDEN);
  });
});
