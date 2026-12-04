/**
 * Page-owned share — lets a page take over the nav's Share button.
 *
 * The nav's generic ShareModal reads the classic Closest/Midpoint stores; a
 * page with its own share format (Analysis: the whole setup as `?s=`)
 * registers a handler while mounted, and the nav calls it instead.
 */
import { createSignal, onCleanup } from 'solid-js';

const [handler, setHandler] = createSignal<(() => void) | null>(null);

/** The mounted page's share handler, if it has one. */
export const pageShareHandler = handler;

/** Call during component setup — unregisters itself on unmount. */
export function usePageShare(fn: () => void) {
  setHandler(() => fn);
  onCleanup(() => {
    if (handler() === fn) setHandler(null);
  });
}
