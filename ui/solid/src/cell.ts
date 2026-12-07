// A value kept twice: as a signal, for what renders it, and plainly, for the functions of the store
// (or the page) that owns it. Solid shows a write to a signal at its next flush, a microtask later,
// and in development it warns about a signal read where nothing tracks it (an effect's second half,
// onSettled). A store's own functions run in just those places, and often straight after a write,
// their own or the one before it in the same turn: which session is signed in, which dataset is
// open, whether a load is running. They ask the plain value, which is current as soon as it's set
// and which Solid never sees.
//
// The same split as the host database's (docs/solid.md): the engine is current at once, the store at
// the next flush. A view never reads the plain side: nothing tracks it, so the view wouldn't follow.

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
