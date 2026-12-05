// A store's value, kept twice: as a signal, for what renders it, and plainly, for the store's own
// functions. Solid shows a write to a signal at its next flush, a microtask later, and in development
// it warns about a signal read where nothing tracks it (an effect's second half, onSettled). A store
// function such as ensureGuilds() is called from just those places, and often straight after a
// write: it asks the plain value, which is current as soon as it's set and which Solid never sees.
//
// The same split as the host database's (docs/solid.md): the engine is current at once, the store at
// the next flush.

import { type Accessor, createSignal } from 'solid-js';

/** The signal's accessor (reactive), the setter (writes both), and the value as it is now (plain). */
export type Cell<T> = [read: Accessor<T>, set: (next: T) => void, now: () => T];

/** A value as a signal and as a plain value, written together. */
export function cell<T>(initial: T): Cell<T> {
  let value = initial;
  // biome-ignore lint/complexity/noBannedTypes: createSignal's own overload excludes functions this way (a function would be a derivation); a cell holds data.
  const [read, write] = createSignal<T>(initial as Exclude<T, Function>);
  return [
    read,
    (next) => {
      value = next;
      write(() => next);
    },
    () => value,
  ];
}
