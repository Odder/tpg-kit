/**
 * Page-owned share — lets a page take over the nav's Share button.
 *
 * The nav's generic ShareModal reads the classic Closest/Midpoint stores; a
 * page with its own share format (Analysis: the whole setup as `?s=`)
 * registers a handler while mounted, and the nav calls it instead.
 */
import { createSignal, onSettled } from 'solid-js';

const [handler, setHandler] = createSignal<(() => void) | null>(null);

/** The mounted page's share handler, if it has one. */
export const pageShareHandler = handler;

/**
 * Call during component setup. The handler registers once the page has settled, and unregisters
 * itself on unmount (unless a newer page's has taken over by then).
 */
export function usePageShare(fn: () => void) {
  onSettled(() => {
    setHandler(() => fn);
    return () => setHandler((current) => (current === fn ? null : current));
  });
}
