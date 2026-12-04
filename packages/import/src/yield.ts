/** Give the browser a chance to paint/handle input between chunks of big work. */
export function yieldToMain(): Promise<void> {
  const s = (globalThis as { scheduler?: { yield?: () => Promise<void> } }).scheduler;
  if (s?.yield) return s.yield();
  return new Promise((resolve) => setTimeout(resolve, 0));
}

/** Rows above which per-column work is split across tasks. */
export const CHUNKY_ROWS = 20_000;
