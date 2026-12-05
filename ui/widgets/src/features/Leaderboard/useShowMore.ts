import { type Accessor, createMemo, createSignal } from 'solid-js';

/** What useShowMore gives a list. */
export interface ShowMore {
  visibleCount: Accessor<number>;
  showMore: () => number;
  /** Slice an array to the currently visible count */
  slice: <T>(arr: T[]) => T[];
}

/**
 * Progressive loading hook for leaderboard lists.
 * Starts by showing `pageSize` items and reveals more on demand.
 * Resets when the total count changes (new data loaded).
 */
export function useShowMore(total: Accessor<number>, pageSize: number = 20): ShowMore {
  // One page, started over whenever the total changes (new data): the total as a memo, so the
  // same total worked out again changes nothing.
  const count = createMemo(total);
  const [visibleCount, setVisibleCount] = createSignal(() => {
    count();
    return pageSize;
  });

  return {
    visibleCount,
    showMore: () => setVisibleCount((c) => Math.min(c + pageSize, total())),
    slice: <T>(arr: T[]) => arr.slice(0, visibleCount()),
  };
}
