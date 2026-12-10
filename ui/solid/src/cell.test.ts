// These pin what a cell is: one value, as a signal for the views and plainly for its owner's functions.
import { createEffect, createRoot, flush } from 'solid-js';
import { describe, expect, it } from 'vitest';
import { cell } from './cell';

/** Runs `read` in an effect and returns what it saw, run by run, and what stops it. */
function watch<T>(read: () => T): { seen: T[]; stop: () => void } {
  const seen: T[] = [];
  const stop = createRoot((dispose) => {
    createEffect(read, (value) => void seen.push(value));
    return dispose;
  });
  flush();
  return { seen, stop };
}

describe('cell', () => {
  it('holds its first value on both sides', () => {
    const [read, , now] = cell('idle');
    expect(read()).toBe('idle');
    expect(now()).toBe('idle');
  });

  it('a write is in the plain value at once and in the signal at the next flush', () => {
    const [read, set, now] = cell(1);
    set(2);
    expect(now()).toBe(2);
    expect(read()).toBe(1);
    flush();
    expect(read()).toBe(2);
    expect(now()).toBe(2);
  });

  it('two writes in one turn: the second function sees the first one’s write, and a view sees only the last', () => {
    const [read, set, now] = cell<string[]>([]);
    const view = watch(read);
    const add = (item: string) => set([...now(), item]); // a store's own function: reads back, then writes
    add('a');
    add('b');
    expect(now()).toEqual(['a', 'b']);
    flush();
    expect(view.seen).toEqual([[], ['a', 'b']]);
    view.stop();
  });

  it('a view follows the signal, and nothing follows the plain value', () => {
    const [read, set, now] = cell(1);
    const view = watch(read);
    const plain = watch(now);
    set(2);
    flush();
    set(3);
    flush();
    expect(view.seen).toEqual([1, 2, 3]);
    expect(plain.seen).toEqual([1]); // read once, as the effect was made: a view that reads `now` never updates
    view.stop();
    plain.stop();
  });

  it('the same value again tells no view; with `equals: false` every write does, the same object included', () => {
    const [read, set] = cell(1);
    const view = watch(read);
    set(1);
    flush();
    expect(view.seen).toEqual([1]);
    view.stop();

    const open = { name: 'a' };
    const [current, setCurrent, currentNow] = cell<{ name: string } | null>(open, { equals: false });
    const page = watch(() => current()?.name);
    open.name = 'b'; // changed in place, then written again
    setCurrent(open);
    expect(currentNow()).toBe(open);
    flush();
    expect(page.seen).toEqual(['a', 'b']);
    page.stop();
  });

  it('holds null and undefined as values', () => {
    const [read, set, now] = cell<number | null | undefined>(null);
    set(undefined);
    expect(now()).toBeUndefined();
    flush();
    expect(read()).toBeUndefined();
    set(null);
    flush();
    expect(read()).toBeNull();
    expect(now()).toBeNull();
  });

  it('made under an owner that ends, it goes on holding what is written', () => {
    let made!: ReturnType<typeof cell<number>>;
    createRoot((dispose) => {
      made = cell(1);
      dispose();
    });
    const [read, set, now] = made;
    set(5);
    expect(now()).toBe(5);
    flush();
    expect(read()).toBe(5);
  });
});
