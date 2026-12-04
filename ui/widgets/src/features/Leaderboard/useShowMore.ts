import { createSignal, createEffect, type Accessor } from 'solid-js';

/**
 * Progressive loading hook for leaderboard lists.
 * Starts by showing `pageSize` items and reveals more on demand.
 * Resets when the total count changes (new data loaded).
 */
export function useShowMore(total: Accessor<number>, pageSize: number = 20) {
  const [visibleCount, setVisibleCount] = createSignal(pageSize);

  // Reset when total changes (new data)
  createEffect((prev: number | undefined) => {
    const t = total();
    if (prev !== undefined && t !== prev) {
      setVisibleCount(pageSize);
    }
    return t;
  }, undefined);

  return {
    visibleCount,
    showMore: () => setVisibleCount((c) => Math.min(c + pageSize, total())),
    /** Slice an array to the currently visible count */
    slice: <T>(arr: T[]) => arr.slice(0, visibleCount()),
  };
}
