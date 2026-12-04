// Runs a Line Heat simulation on a pool of workers and merges what they add.
//
// One worker pilots a few rounds to find where the lines go; the grid is cut
// over that box; then every worker draws its share of the rounds and posts
// sums as it goes. `onSums` sees the running total after every post.

import type { GenerationSettings } from '@tpg-kit/targets';
import { addSums, emptySums, gridFor, type HeatGrid, type HeatSums, type RoundLine } from './grid';
import type { LineHeatRequest, LineHeatResponse } from './worker';

export interface HeatRunCallbacks {
  onGrid: (grid: HeatGrid, sample: RoundLine[]) => void;
  /** The running total (the same object every time, mutated). */
  onSums: (total: HeatSums, roundsPerSecond: number) => void;
  onDone: () => void;
  onError: (message: string) => void;
}

export interface HeatRun {
  cancel: () => void;
}

/** What the client uses of a Worker. A DOM Worker is one. */
export interface LineHeatWorker {
  postMessage(message: LineHeatRequest): void;
  // biome-ignore lint/suspicious/noExplicitAny: a DOM Worker's handler takes a MessageEvent
  onmessage: ((e: any) => void) | null;
  // biome-ignore lint/suspicious/noExplicitAny: a DOM Worker's handler takes an ErrorEvent
  onerror: ((e: any) => void) | null;
  terminate(): void;
}

export interface LineHeatClientOptions {
  /**
   * How many cores the device has, read at the start of every run (the app passes
   * `() => navigator.hardwareConcurrency`). A run uses one Worker fewer, at least 1 and at most 6;
   * with no answer, 4 cores.
   */
  hardwareConcurrency?: () => number | undefined;
}

export interface LineHeatClient {
  runLineHeat(settings: GenerationSettings, rounds: number, cb: HeatRunCallbacks): HeatRun;
}

const PILOT_ROUNDS = 25;

/**
 * The client around the Workers the app makes (D37), whose entry routes messages to
 * createLineHeatHandler. `spawnWorker` makes one; a run makes 1 to 6 and terminates them all
 * when it ends, fails or is cancelled.
 */
export function createLineHeatClient(spawnWorker: () => LineHeatWorker, options: LineHeatClientOptions = {}): LineHeatClient {
  const hardwareConcurrency = options.hardwareConcurrency ?? (() => undefined);
  let nextId = 1;

  function runLineHeat(settings: GenerationSettings, rounds: number, cb: HeatRunCallbacks): HeatRun {
    const id = nextId++;
    const size = Math.max(1, Math.min(6, (hardwareConcurrency() || 4) - 1));
    const workers: LineHeatWorker[] = [];
    let stopped = false;

    const spawn = () => {
      const w = spawnWorker();
      workers.push(w);
      return w;
    };
    const stop = () => {
      stopped = true;
      for (const w of workers) w.terminate();
      workers.length = 0;
    };
    const fail = (message: string) => {
      if (stopped) return;
      stop();
      cb.onError(message);
    };
    const send = (w: LineHeatWorker, req: LineHeatRequest) => w.postMessage(req);

    const pilot = spawn();
    pilot.onerror = (e) => fail(e.message || 'The simulation worker failed to start.');
    pilot.onmessage = (event: { data: LineHeatResponse }) => {
      const msg = event.data;
      if (msg.id !== id || stopped) return;
      if (msg.type === 'error') return fail(msg.message);
      if (msg.type !== 'pilot') return;
      const grid = gridFor(msg.box);
      cb.onGrid(grid, msg.sample);
      start(grid);
    };
    send(pilot, { type: 'pilot', id, settings, rounds: PILOT_ROUNDS });

    function start(grid: HeatGrid) {
      const total = emptySums(grid);
      const pool = [workers[0], ...Array.from({ length: size - 1 }, spawn)];
      const began = performance.now();
      let finished = 0;
      pool.forEach((w, i) => {
        const share = Math.floor(rounds / size) + (i < rounds % size ? 1 : 0);
        if (share === 0) {
          finished++;
          return;
        }
        w.onerror = (e) => fail(e.message || 'A simulation worker crashed.');
        w.onmessage = (event: { data: LineHeatResponse }) => {
          const msg = event.data;
          if (msg.id !== id || stopped) return;
          if (msg.type === 'error') return fail(msg.message);
          if (msg.type !== 'sums') return;
          addSums(total, msg.sums);
          cb.onSums(total, total.rounds / ((performance.now() - began) / 1000));
          if (msg.done && ++finished === pool.length) {
            stop();
            cb.onDone();
          }
        };
        send(w, { type: 'run', id, settings, grid, rounds: share });
      });
      if (finished === pool.length) {
        stop();
        cb.onDone();
      }
    }

    return { cancel: stop };
  }

  return { runLineHeat };
}
