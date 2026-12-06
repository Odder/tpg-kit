// A piece of a page's state, kept twice: as a signal, for what renders it, and plainly, for the
// page's own actions. Solid shows a write to a signal at its next flush, a microtask later, and an
// action often needs what it, or the action before it in the same turn, just wrote: which dataset is
// open, which point is selected, which dataset My CSV follows. An action asks the plain value, which
// is current as soon as it's set. (The shell's stores keep theirs the same way.)

import { type Accessor, createSignal } from 'solid-js';

/** The signal's accessor (reactive), the setter (writes both), and the value as it is now (plain). */
export type Cell<T> = [read: Accessor<T>, set: (next: T) => void, now: () => T];

/** A value as a signal and as a plain value, written together. `equals: false` tells the views about every write. */
export function cell<T>(initial: T, options: { equals?: false } = {}): Cell<T> {
  let value = initial;
  // biome-ignore lint/complexity/noBannedTypes: createSignal's own overload excludes functions this way (a function would be a derivation); a cell holds data.
  const [read, write] = createSignal<T>(initial as Exclude<T, Function>, options);
  return [
    read,
    (next) => {
      value = next;
      write(() => next);
    },
    () => value,
  ];
}
