// A value that changes over time, in a shape any framework can follow (docs/architecture.md,
// "Package conventions"). @tpg-kit/solid turns one into a signal with fromReadable(r); a React
// fork would hand get and subscribe to useSyncExternalStore.

/** A value that changes over time. */
export interface Readable<T> {
  /** The current value. */
  get(): T;
  /** Calls `fn` with every new value from the next change on. */
  subscribe(fn: (value: T) => void): () => void; // returns unsubscribe
}

/**
 * A `Readable` its owner can `set`. Hand consumers only the `Readable` part, so they can follow
 * the value but not change it.
 *
 * - `subscribe(fn)` doesn't call `fn` straight away: read the current value with `get()`. Every
 *   call is a subscription of its own, even for the same `fn`. Its unsubscribe works once;
 *   calling it again does nothing.
 * - `set(value)` does nothing when `Object.is(value, get())`. Otherwise it stores the value, so
 *   `get()` returns it at once, and calls every subscriber with it, in subscription order.
 * - Unsubscribing during a notification is safe. A subscriber that's unsubscribed before its
 *   turn isn't called, and `fn` is never called after its unsubscribe returns. A subscriber added
 *   during a notification hears from the next change on.
 * - A subscriber that throws doesn't stop the others. Once every subscriber has been called,
 *   `set` rethrows the first error; any later ones are dropped.
 * - A `set` from inside a subscriber is queued. The current round of notifications finishes
 *   first, then every subscriber gets the newer value, so each one sees the changes in order and
 *   none is called re-entrantly. `get()` returns the newer value straight away, also during the
 *   rest of the current round. The outermost `set` delivers the queued values and rethrows the
 *   first error of all its rounds; a `set` made inside a subscriber never throws.
 */
export function createReadable<T>(initial: T): Readable<T> & { set(value: T): void } {
  type Subscription = { fn: (value: T) => void; active: boolean };

  let value = initial;
  // Copy on write: subscribe and unsubscribe replace the array, so a round of notifications can
  // walk the array it started with.
  let subscriptions: Subscription[] = [];
  // The values still to deliver, while a round of notifications runs.
  const queue: T[] = [];
  let notifying = false;

  return {
    get: () => value,

    set(next) {
      if (Object.is(next, value)) return;
      value = next;
      queue.push(next);
      if (notifying) return; // the outermost set delivers it after the current round

      notifying = true;
      let failed: { error: unknown } | undefined;
      try {
        for (let i = 0; i < queue.length; i++) {
          const delivered = queue[i];
          for (const sub of subscriptions) {
            if (!sub.active) continue;
            try {
              sub.fn(delivered);
            } catch (error) {
              failed ??= { error };
            }
          }
        }
      } finally {
        queue.length = 0;
        notifying = false;
      }
      if (failed) throw failed.error;
    },

    subscribe(fn) {
      const sub: Subscription = { fn, active: true };
      subscriptions = [...subscriptions, sub];
      return () => {
        if (!sub.active) return;
        sub.active = false;
        subscriptions = subscriptions.filter((s) => s !== sub);
      };
    },
  };
}
