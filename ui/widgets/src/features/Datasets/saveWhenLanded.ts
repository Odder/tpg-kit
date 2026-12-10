// When a roster card asks its roster to save, after replacing or appending a list.
import { onSettled } from 'solid-js';

/**
 * Has the roster save itself once the writes just made show in its store. Call it in the run that
 * made them.
 *
 * A roster's `save…ToStorage` is the page's own and reads the page's store, and a store shows a write
 * at Solid's flush: a microtask later as a rule, but only when the answer lands while Solid holds the
 * tick (an on-screen async memo that reads the roster is asking again: docs/solid.md, "held"). A save
 * queued as a microtask would then store the list from before the write, and nothing would save
 * again. Outside an owner, as a handler and what it awaits are, `onSettled` waits for just that: the
 * tick's writes on the page.
 */
export function saveWhenLanded(save: () => void): void {
  onSettled(() => {
    // Called for what it does, its result dropped: outside an owner onSettled refuses a cleanup, and
    // would take whatever a save returned for one.
    save();
  });
}
