import { createEffect, createSignal, onCleanup, type Accessor } from 'solid-js';
import { computeRadiusOutline, type OutlineInfo } from './radius-client';
import type { Coordinate } from '@tpg-kit/geo';

export interface RadiusContours {
  /** The outline to draw with a RadiusLayer; null while off or empty. */
  outline: Accessor<OutlineInfo | null>;
  /** A newer outline is being worked out — the previous one stays drawn. */
  busy: Accessor<boolean>;
}

interface Options {
  /** Null (or empty) turns the layer off. */
  points: Accessor<readonly Coordinate[] | null>;
  radiusKm: Accessor<number>;
}

/**
 * Keeps a radius outline ("everywhere within N of these points") in step
 * with its inputs. The work runs in a worker, latest-wins: while one outline
 * is being computed only the newest request waits behind it, so typing a new
 * radius never queues up a backlog.
 */
export function useRadiusContours(opts: Options): RadiusContours {
  const [outline, setOutline] = createSignal<OutlineInfo | null>(null);
  const [busy, setBusy] = createSignal(false);
  let seq = 0; // bumped on every input change; only the newest result lands
  let running = false;
  let queued: { points: readonly Coordinate[]; radiusKm: number; seq: number } | null = null;

  const run = (points: readonly Coordinate[], radiusKm: number, mine: number) => {
    running = true;
    computeRadiusOutline(points, radiusKm)
      .then(
        (o) => {
          if (mine !== seq) return;
          setOutline(o);
          setBusy(false);
        },
        (err) => {
          if (mine !== seq) return;
          setBusy(false);
          console.warn('[radius] outline failed', err);
        },
      )
      .finally(() => {
        running = false;
        const q = queued;
        queued = null;
        if (q && q.seq === seq) run(q.points, q.radiusKm, q.seq);
      });
  };

  createEffect(() => {
    const points = opts.points();
    const radiusKm = opts.radiusKm();
    const mine = ++seq;
    if (!points || points.length === 0 || !(radiusKm > 0)) {
      queued = null;
      setOutline(null);
      setBusy(false);
      return;
    }
    setBusy(true);
    if (running) queued = { points, radiusKm, seq: mine };
    else run(points, radiusKm, mine);
  });
  onCleanup(() => {
    seq++;
    queued = null;
  });

  return { outline, busy };
}
