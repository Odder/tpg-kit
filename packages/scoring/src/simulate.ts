/**
 * Simulate a run of consecutive rounds from one generator — a season on
 * fast-forward.
 *
 * "Sample round" answers *what does one round look like*, and "Distribution"
 * *where do targets tend to land*. Neither can show the thing a carry-over rule
 * actually does, which only exists ACROSS rounds: how far each draw is pushed
 * from the last few, and whether the rule still leaves anywhere to go by round
 * twenty. So this replays the real loop — draw a round, feed it back as
 * history, draw the next — and reports what came out.
 *
 * Deliberately separate from generator.ts: that module is on the Fair Draw
 * verifier's import path and stays lean. Nothing here is ever part of a draw.
 */

import { prepareGeneration, sampleTargetSet, type GenerationOptions } from '@tpg-kit/targets';
import { carryOverActive, resolveCarryOver, type CarriedTarget } from './carry-over';
import type { GenRegion } from '@tpg-kit/targets';
import type { FieldZone } from '@tpg-kit/targets';
import type { GeneratedTarget, GenerationSettings } from './types';

export interface SimulatedRound {
  /** 1-based position in the simulation. */
  index: number;
  targets: GeneratedTarget[];
  /**
   * The carry-over masks that were in force WHEN THIS ROUND WAS DRAWN — kept
   * so playback can show the board exactly as the sampler saw it, rather than
   * reconstructing an approximation of it afterwards.
   */
  zones: FieldZone[];
}

export interface SimulationStats {
  /** Rounds actually drawn (short of the request when it ran dry). */
  rounds: number;
  targets: number;
  /**
   * Set when the constraints ran out of room partway through. Not a metric —
   * an outcome the host has to act on, and the one thing here that still needs
   * saying in words, because a playback that simply stops early can't explain
   * why it stopped.
   */
  ranDry?: { afterRounds: number; message: string };
}

export interface SimulationResult {
  rounds: SimulatedRound[];
  stats: SimulationStats;
  /** The look-back the run used (0 = no rule) — playback needs it to know
   *  which earlier rounds are still holding ground at any given step. */
  lookback: number;
}

export interface SimulateOptions extends GenerationOptions {
  /**
   * Rounds already on the real timeline, oldest first, that the FIRST simulated
   * round should carry in — so a simulation run mid-season continues from where
   * the competition actually is instead of an imaginary clean slate.
   */
  seed?: CarriedTarget[][];
  /** Pickable regions, for a region carry-over rule and the distinct count. */
  regions?: GenRegion[];
  onProgress?: (done: number, total: number) => void;
}

/** Hard cap — a simulation is a preview, not a batch job. */
export const MAX_SIMULATED_ROUNDS = 100;

/** Every point a round put on the map (both ends of a line). */
function pointsOf(targets: GeneratedTarget[]): { lat: number; lng: number }[] {
  return targets.flatMap((t) => (t.lineEnd ? [t.coord, t.lineEnd] : [t.coord]));
}

/** The circular masks a resolved settings object carries, for playback. */
function zonesOf(settings: GenerationSettings): FieldZone[] {
  return (settings.exclusions ?? [])
    .filter((z) => z.source === 'carryOver' && z.enabled && z.center && (z.radiusKm ?? 0) > 0)
    .map((z) => ({
      center: z.center!,
      radiusKm: z.radiusKm!,
      weight: z.mode === 'discourage' ? (z.weight ?? 0.2) : 0,
      ...(z.falloff ? { falloff: z.falloff } : {}),
    }));
}

/**
 * Draw `count` rounds back to back, each carrying the ones before it.
 *
 * Stops early and reports `ranDry` when a round can't be placed — that failure
 * IS the answer for a rule that paints itself into a corner, so it's a result,
 * not an error. Anything that fails on the very first round (bad GeoJSON, an
 * impossible length range) is a real setup problem and throws, exactly as a
 * normal draw would.
 */
export async function simulateRounds(settings: GenerationSettings, count: number, opts: SimulateOptions = {}): Promise<SimulationResult> {
  const total = Math.max(1, Math.min(MAX_SIMULATED_ROUNDS, Math.floor(count)));
  const regions = opts.regions ?? [];
  const carryOn = carryOverActive(settings.carryOver);
  const lookback = carryOn ? Math.max(1, settings.carryOver!.lookback) : 0;

  // History as ROUNDS, so the window slides a round at a time — an empty round
  // still occupies its slot, matching how the real timeline behaves.
  const history: CarriedTarget[][] = carryOn ? [...(opts.seed ?? [])] : [];

  // With no carry-over every round is independent, so the (expensive) area +
  // weight resolution can be done once and reused for all of them.
  const shared = carryOn ? null : await prepareGeneration(settings, opts);

  const rounds: SimulatedRound[] = [];
  let ranDry: SimulationStats['ranDry'];

  for (let i = 0; i < total; i++) {
    try {
      let targets: GeneratedTarget[];
      let zones: FieldZone[] = [];
      if (shared) {
        targets = sampleTargetSet(shared);
      } else {
        const window = history.slice(-lookback).flat();
        const resolved = resolveCarryOver(settings, window, regions);
        zones = zonesOf(resolved);
        targets = sampleTargetSet(await prepareGeneration(resolved, opts));
      }
      rounds.push({ index: i + 1, targets, zones });
      history.push(pointsOf(targets).map((coord) => ({ coord, roundIndex: i + 1 })));
    } catch (e) {
      // The first round failing is a broken setup, not a cornered rule.
      if (i === 0) throw e;
      ranDry = { afterRounds: i, message: (e as Error).message };
      break;
    }
    opts.onProgress?.(i + 1, total);
    // Yield so the progress overlay paints and the page stays interactive.
    if (opts.onProgress) await new Promise<void>((r) => setTimeout(r, 0));
  }

  return {
    rounds,
    lookback,
    stats: {
      rounds: rounds.length,
      targets: rounds.reduce((n, r) => n + r.targets.length, 0),
      ...(ranDry ? { ranDry } : {}),
    },
  };
}
