// Line Heat worker: draws rounds with the REAL generator (lib/host/generator —
// the same code a host's Generate button runs) and adds each one to the sums.
//
// 'pilot' draws a few rounds to find where the lines go (the grid's box);
// 'run' then draws `rounds` rounds and posts what it added every ~250 ms, its
// arrays transferred and started afresh, so the page can merge workers.

import { prepareGeneration, sampleTargetSet, type GenerationContext } from '@tpg-kit/targets';
import type { GenerationSettings } from '@tpg-kit/targets';
import { addRound, emptySums, fieldContext, EARTH_RADIUS_KM, type HeatGrid, type HeatSums, type RoundLine } from './grid';

export type LineHeatRequest =
  | { type: 'pilot'; id: number; settings: GenerationSettings; rounds: number }
  | { type: 'run'; id: number; settings: GenerationSettings; grid: HeatGrid; rounds: number }
  | { type: 'cancel' };

export type LineHeatResponse =
  | { type: 'pilot'; id: number; box: { west: number; south: number; east: number; north: number }; sample: RoundLine[] }
  | { type: 'sums'; id: number; sums: HeatSums; done: boolean; ms: number }
  | { type: 'error'; id: number; message: string };

/**
 * Where the handler's replies go: the entry's `self.postMessage(msg, transfer)`. A 'sums' reply
 * hands over its four arrays' buffers; the handler never touches them again.
 */
export type LineHeatPost = (msg: LineHeatResponse, transfer: ArrayBufferLike[]) => void;

const yieldNow = () => new Promise<void>((r) => setTimeout(r, 0));

function draw(gen: GenerationContext): RoundLine[] {
  return sampleTargetSet(gen).filter((t): t is RoundLine => !!t.lineEnd);
}

/** Box of the arcs (sampled along each), the antimeridian handled by giving up: whole world. */
function boxOf(rounds: RoundLine[][]): { west: number; south: number; east: number; north: number } {
  let west = 180,
    east = -180,
    south = 90,
    north = -90;
  const DEG = Math.PI / 180;
  for (const round of rounds)
    for (const s of round) {
      const a = s.coord,
        b = s.lineEnd;
      const la1 = a.lat * DEG,
        ln1 = a.lng * DEG,
        la2 = b.lat * DEG,
        ln2 = b.lng * DEG;
      const A = [Math.cos(la1) * Math.cos(ln1), Math.cos(la1) * Math.sin(ln1), Math.sin(la1)];
      const B = [Math.cos(la2) * Math.cos(ln2), Math.cos(la2) * Math.sin(ln2), Math.sin(la2)];
      for (let i = 0; i <= 24; i++) {
        // Chord interpolation, renormalised: on the great circle, fine for a box.
        const t = i / 24;
        const x = A[0] * (1 - t) + B[0] * t,
          y = A[1] * (1 - t) + B[1] * t,
          z = A[2] * (1 - t) + B[2] * t;
        const l = Math.hypot(x, y, z) || 1;
        const lat = Math.asin(z / l) / DEG,
          lng = Math.atan2(y, x) / DEG;
        west = Math.min(west, lng);
        east = Math.max(east, lng);
        south = Math.min(south, lat);
        north = Math.max(north, lat);
      }
    }
  if (east - west > 300) {
    west = -180;
    east = 180;
  }
  const pad = 2;
  return {
    west: Math.max(-180, west - pad),
    east: Math.min(180, east + pad),
    south: Math.max(-85, south - pad),
    north: Math.min(85, north + pad),
  };
}

/**
 * The worker's message handler (D37): give it each message's data. One per Worker: a newer
 * request, or a 'cancel', stops the one before.
 */
export function createLineHeatHandler(postMessage: LineHeatPost): (req: LineHeatRequest) => Promise<void> {
  let active = 0;

  const post = (msg: LineHeatResponse, transfer: ArrayBufferLike[] = []) => postMessage(msg, transfer);

  return async (req: LineHeatRequest) => {
    if (req.type === 'cancel') {
      active = -1;
      return;
    }
    active = req.id;
    try {
      const gen = await prepareGeneration(req.settings);
      if (req.type === 'pilot') {
        const rounds: RoundLine[][] = [];
        for (let i = 0; i < req.rounds && active === req.id; i++) rounds.push(draw(gen));
        if (active === req.id) post({ type: 'pilot', id: req.id, box: boxOf(rounds), sample: rounds[0] ?? [] });
        return;
      }

      const g = req.grid;
      const field = fieldContext(g);
      // Steps a quarter of a cell's height: the random phase keeps the deposit exact on average.
      const stepKm = (((g.step * Math.PI) / 180) * EARTH_RADIUS_KM) / 4;
      let sums = emptySums(g);
      let last = performance.now();
      let busy = 0;
      for (let i = 0; i < req.rounds; i++) {
        if (active !== req.id) return;
        const t0 = performance.now();
        addRound(g, sums, draw(gen), gen.count, field, stepKm);
        busy += performance.now() - t0;
        const now = performance.now();
        const done = i === req.rounds - 1;
        if (done || now - last > 250) {
          post({ type: 'sums', id: req.id, sums, done, ms: busy }, [sums.length.buffer, sums.ends.buffer, sums.gap.buffer, sums.within.buffer]);
          sums = emptySums(g);
          busy = 0;
          last = now;
          await yieldNow(); // let a cancel in
        }
      }
    } catch (err) {
      if (active === req.id) post({ type: 'error', id: req.id, message: err instanceof Error ? err.message : String(err) });
    }
  };
}
