import type { Readable } from '@tpg-kit/base';
import { type Accessor, createSignal, getOwner, onCleanup } from 'solid-js';

/**
 * A `Readable` (@tpg-kit/base) as a Solid accessor: reading it in a computation tracks the
 * Readable's value, like reading a signal.
 *
 * - **It subscribes on first use.** Nothing subscribes until the accessor is first read. That
 *   read subscribes once, into a signal that starts at `r.get()`; every later read is that
 *   signal's.
 * - **Inside a reactive owner** (a component, a `createRoot`, a computation), the subscription
 *   ends when that owner is cleaned up: disposed, or a computation re-run. From then on the
 *   accessor returns `r.get()`, the current value, untracked, and subscribes nothing.
 * - **Outside an owner** (at the top of a module), it subscribes on first use and never
 *   unsubscribes: it lives as long as the Readable, as a module-level signal does. Make one per
 *   Readable there, not one per call. The same goes for Solid's unowned root,
 *   `createRoot(() => …)` with no `dispose` parameter (what `appMemo` uses), whose cleanups
 *   Solid never runs.
 * - **A new value shows at Solid's next flush**, as a signal write does: a read straight after the
 *   Readable publishes still returns the value before, and what follows it runs once per flush
 *   with the newest value (`flush()` from `solid-js` brings it forward, in a test say).
 * - **Equality is the Readable's own, `Object.is`.** A value equal to the current one runs
 *   nothing, NaN after NaN included; -0 after 0 is a change. (A `Readable` from
 *   `createReadable` never publishes an equal value; another implementation might.)
 * - Function values are stored as they are, never called as an updater or run as a derivation.
 * - A Readable may publish from anywhere, a computation or a component's setup included: the
 *   signal underneath is this adapter's own (`ownedWrite`), not app state written from a scope.
 *
 * A React fork does the same with `useSyncExternalStore(r.subscribe, r.get)`.
 */
/** The value in a box: a signal given a function would run it as a derivation (and call one it's set to as an updater). */
interface Box<T> {
  readonly value: T;
}
const sameValue = <T>(a: Box<T>, b: Box<T>): boolean => Object.is(a.value, b.value);

export function fromReadable<T>(r: Readable<T>): Accessor<T> {
  let read: Accessor<Box<T>> | undefined; // the signal, while subscribed
  let stop: (() => void) | undefined;
  let ended = false; // the owner was cleaned up
  if (getOwner()) {
    onCleanup(() => {
      ended = true;
      read = undefined;
      const unsubscribe = stop;
      stop = undefined;
      unsubscribe?.();
    });
  }
  return () => {
    if (ended) return r.get();
    if (!read) {
      const [box, setBox] = createSignal<Box<T>>({ value: r.get() }, { equals: sameValue, ownedWrite: true });
      stop = r.subscribe((next) => setBox({ value: next }));
      read = box;
    }
    return read().value;
  };
}
