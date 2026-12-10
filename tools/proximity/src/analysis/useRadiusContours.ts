import { type Accessor, createEffect, createMemo, createSignal, onCleanup } from 'solid-js';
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

/** What the Worker is asked: these points, this far around each. */
interface Question {
  points: readonly Coordinate[];
  radiusKm: number;
}

/**
 * Keeps a radius outline ("everywhere within N of these points") in step
 * with its inputs. The work runs in a worker, latest-wins: while one outline
 * is being computed only the newest request waits behind it, so typing a new
 * radius never queues up a backlog.
 */
export function useRadiusContours(opts: Options): RadiusContours {
  // The question as it stands, a new one for every change of the points or the radius, or null when
  // there's nothing to draw. Plain copies: the points may be a store's, and the Worker call must not read a store.
  const question = createMemo<Question | null>(() => {
    const points = opts.points()?.map((p): Coordinate => ({ lat: p.lat, lng: p.lng })) ?? null;
    const radiusKm = opts.radiusKm();
    return points && points.length > 0 && radiusKm > 0 ? { points, radiusKm } : null;
  });
  // The outline is the last answer's, kept while the next is worked out, and none as soon as there's
  // nothing to draw. Only the Worker's answers write it.
  const [outline, setOutline] = createSignal<OutlineInfo | null>((last) => (question() ? (last ?? null) : null));
  // The question the Worker last answered (or failed on): the layer is busy until that is the one asked.
  const [answered, setAnswered] = createSignal<Question | null>(null);
  const busy = () => {
    const q = question();
    return q !== null && answered() !== q;
  };

  let seq = 0; // bumped on every input change; only the newest result lands
  let running = false;
  let queued: { question: Question; seq: number } | null = null;

  const run = (q: Question, mine: number) => {
    running = true;
    computeRadiusOutline(q.points, q.radiusKm)
      .then(
        (o) => {
          if (mine !== seq) return;
          setOutline(o);
          setAnswered(q);
        },
        (err) => {
          if (mine !== seq) return;
          setAnswered(q);
          console.warn('[radius] outline failed', err);
        },
      )
      .finally(() => {
        running = false;
        const next = queued;
        queued = null;
        if (next && next.seq === seq) run(next.question, next.seq);
      });
  };

  // The worker is outside Solid: the effect hands it the newest question and writes nothing itself.
  // What shows meanwhile (the last outline, `busy`) is read off the question and the answers above.
  createEffect(question, (q) => {
    const mine = ++seq;
    if (!q) {
      queued = null;
      return;
    }
    if (running) queued = { question: q, seq: mine };
    else run(q, mine);
  });
  onCleanup(() => {
    seq++;
    queued = null;
  });

  return { outline, busy };
}
