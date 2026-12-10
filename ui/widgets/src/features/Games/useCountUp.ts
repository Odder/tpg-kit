import { type Accessor, createEffect, createSignal } from 'solid-js';

/**
 * Animate a number from 0 → target with an ease-out curve. Used for the
 * standings "count-up" totals. Respects `prefers-reduced-motion` (snaps).
 */
export function useCountUp(target: () => number, durationMs = 900): Accessor<number> {
  const [value, setValue] = createSignal(0);

  createEffect(target, (end) => {
    const reduce = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (reduce || end === 0) {
      setValue(end);
      return;
    }

    let raf = 0;
    let start = 0;
    const from = 0;
    const step = (ts: number) => {
      if (!start) start = ts;
      const t = Math.min(1, (ts - start) / durationMs);
      const eased = 1 - Math.pow(1 - t, 3); // easeOutCubic
      setValue(from + (end - from) * eased);
      if (t < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  });

  return value;
}
