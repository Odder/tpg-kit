/**
 * Group-mode strategy worker — thin shim over the Rust+rayon `compute_strategy`
 * WASM export. The full algorithm (depth-1 fictitious play, depth-2/3/4 nested
 * mini-FP, Hungarian smart-everyone fallback) lives in `wasm/src/strategy.rs`.
 *
 * This worker exists for two reasons:
 *   1. WASM is loaded with its own rayon thread pool here, isolated from the
 *      main-thread WASM instance. Calling `compute_strategy` blocks whatever
 *      thread it runs on while the rayon workers do their thing — keeping that
 *      blocking off the main thread is the whole point of this Worker.
 *   2. The progress callback Rust calls back into is `postMessage` glue, so it
 *      needs to live in a JS realm with this worker's `ctx`.
 *
 * The marshaling here is mechanical:
 *   - Flatten `WorkerInput.teams[].members[]` into parallel typed arrays
 *     (member_counts, current_distances, enabled_mask, has_points_mask, and
 *     one big concatenated pool_distances buffer)
 *   - Pass scalar config via a JsValue object
 *   - Decode the flat result back into `StrategyRecommendation[]`
 *
 * Strings (memberId/memberName) never cross the WASM boundary — Rust returns
 * member indices into my team's full members array and we map them back here.
 */

import type { StrategyRecommendation, StrategyReportData, WorkerInput, WorkerOutput, WorkerTeam } from './types';

/**
 * What the handler runs, passed in by the app's Worker entry (D37): `@tpg-kit/geo-wasm`'s
 * `init`, `wasmComputeStrategy` and `wasmThreadCount`. The entry decides the source and the
 * threads, for example `navigator.hardwareConcurrency ?? 4`:
 *
 *   init: () => init(wasmUrl, { threads: self.navigator?.hardwareConcurrency ?? 4 })
 */
export interface StrategyKernels {
  /** Load the module and start its thread pool. Called once, on the first message. */
  init: () => Promise<unknown>;
  /** The generated `compute_strategy`. It blocks the thread it runs on. */
  computeStrategy: (
    memberCounts: Uint32Array,
    currentDistances: Float64Array,
    enabledMask: Uint8Array,
    hasPointsMask: Uint8Array,
    poolDistances: Float64Array,
    config: Record<string, number>,
    progressCb: (phase: number, step: number, total: number, converged: number) => void,
    reportCb: (data: StrategyReportData) => void,
  ) => Float64Array;
  /** The rayon pool's size (1 without one). */
  threadCount: () => number;
}

type WasmModule = StrategyKernels;

/** Where the handler's replies go: the entry's `self.postMessage`. */
type StrategyPost = { postMessage: (msg: WorkerOutput) => void };

/**
 * The worker's message handler: give it each message's data. One per Worker: it loads the
 * kernels once, and every message waits for that same load.
 */
export function createStrategyHandler(kernels: StrategyKernels, post: (msg: WorkerOutput) => void): (input: WorkerInput) => Promise<void> {
  const ctx: StrategyPost = { postMessage: post };

  let wasm: WasmModule | null = null;
  let wasmInitPromise: Promise<void> | null = null;

  async function ensureWasm(): Promise<WasmModule> {
    if (wasm) return wasm;
    if (!wasmInitPromise) {
      wasmInitPromise = (async () => {
        const t0 = performance.now();
        // The pool starts in init (geo-wasm logs whether it did, and falls back to one thread).
        await kernels.init();
        console.log(`[strategyWorker] WASM ready in ${(performance.now() - t0).toFixed(0)}ms, ` + `rayon thread pool: ${kernels.threadCount()} threads`);
        wasm = kernels;
      })();
    }
    await wasmInitPromise;
    return wasm!;
  }

  return async (input: WorkerInput) => {
    try {
      const w = await ensureWasm();
      runStrategy(ctx, w, input);
    } catch (e) {
      const msg: WorkerOutput = {
        type: 'error',
        requestId: input.requestId,
        error: e instanceof Error ? e.message : String(e),
      };
      ctx.postMessage(msg);
    }
  };
}

function runStrategy(ctx: StrategyPost, w: WasmModule, input: WorkerInput) {
  const { requestId, myTeamId, teams, poolSize } = input;

  const myTeamIndex = teams.findIndex((t) => t.id === myTeamId);
  if (myTeamIndex < 0) {
    ctx.postMessage({
      type: 'error',
      requestId,
      error: 'My team not found',
    } satisfies WorkerOutput);
    return;
  }

  // ─── Marshal teams into flat typed arrays ────────────────────────────
  const numTeams = teams.length;
  let totalMembers = 0;
  for (const t of teams) totalMembers += t.members.length;

  const memberCounts = new Uint32Array(numTeams);
  const currentDistances = new Float64Array(totalMembers);
  const enabledMask = new Uint8Array(totalMembers);
  const hasPointsMask = new Uint8Array(totalMembers);
  const poolDistances = new Float64Array(totalMembers * poolSize);

  let offset = 0;
  for (let t = 0; t < numTeams; t++) {
    const team = teams[t];
    memberCounts[t] = team.members.length;
    for (let m = 0; m < team.members.length; m++) {
      const member = team.members[m];
      currentDistances[offset] = member.currentDistance;
      enabledMask[offset] = member.enabled ? 1 : 0;
      hasPointsMask[offset] = member.hasPoints ? 1 : 0;
      // member.poolDistances is already a Float64Array of length poolSize.
      // .set is a fast memcpy into the concatenated buffer.
      poolDistances.set(member.poolDistances, offset * poolSize);
      offset++;
    }
  }

  const config = {
    myTeamIndex,
    poolSize,
    numFutureSamples: input.numFutureSamples,
    samplingSeed: input.samplingSeed >>> 0,
    maxIterations: input.maxIterations,
    refinementK: input.refinementK,
    round2Samples: input.round2Samples,
    round3Samples: input.round3Samples,
    round4Samples: input.round4Samples,
    innerFpIterations: input.innerFpIterations,
    innerHungarianSamples: input.innerHungarianSamples,
    lookaheadDepth: input.lookaheadDepth,
    // Rust enum: 0 = deep, 1 = monteCarlo. Keeping the JS-side string as the
    // canonical form (in WorkerInput / config UI) and converting at the wasm
    // boundary keeps the type system honest.
    algorithm: input.algorithm === 'monteCarlo' ? 1 : 0,
  };

  // ─── Progress callback: Rust calls this between phases / candidates ──
  // Phase 0 = fp, Phase 1 = refining
  const progressCb = (phase: number, step: number, total: number, converged: number) => {
    const msg: WorkerOutput = {
      type: 'progress',
      requestId,
      phase: phase === 0 ? 'fp' : 'refining',
      step,
      totalSteps: total,
      converged: converged !== 0,
    };
    ctx.postMessage(msg);
  };

  // ─── Report callback: Rust calls this once at the end with the rich
  // strategy report (per-opponent submission distributions, per-candidate
  // rank histograms, average-game projection). Captured in a closure so we
  // can include it in the final 'done' message.
  let reportData: StrategyReportData | null = null;
  const reportCb = (data: StrategyReportData) => {
    reportData = data;
    console.log(`[strategyWorker] report received: ${data.numRound1Samples} samples, ` + `${data.teams.length} teams, ${data.myCandidates.length} candidates`);
  };

  // ─── Run the compute. Blocks this worker thread; rayon parallelizes. ─
  const t0 = performance.now();
  const result = w.computeStrategy(memberCounts, currentDistances, enabledMask, hasPointsMask, poolDistances, config, progressCb, reportCb);
  const elapsed = performance.now() - t0;
  console.log(
    `[strategyWorker] compute_strategy: ${elapsed.toFixed(0)}ms ` +
      `(teams=${numTeams}, members=${totalMembers}, pool=${poolSize}, ` +
      `depth=${input.lookaheadDepth}, samples=${input.numFutureSamples})`,
  );

  // ─── Decode flat result ─────────────────────────────────────────────
  // Layout: [num_results, iterations_run, converged,
  //          (member_index, current_points, future_points_sum, total)…]
  const numResults = result[0] | 0;
  const iterationsRun = result[1] | 0;
  const converged = result[2] !== 0;

  const myTeam: WorkerTeam = teams[myTeamIndex];
  const futureRoundsForMe = myTeam.members.filter((m) => m.enabled && m.hasPoints).length - 1;

  const recommendations: StrategyRecommendation[] = [];
  for (let i = 0; i < numResults; i++) {
    const base = 3 + i * 4;
    const memberIndex = result[base] | 0;
    const currentPoints = result[base + 1];
    const futurePointsSum = result[base + 2];
    const totalExpectedPoints = result[base + 3];
    const member = myTeam.members[memberIndex];
    recommendations.push({
      memberId: member.id,
      memberName: member.name,
      currentDistance: member.currentDistance,
      currentPoints,
      expectedFuturePointsPerRound: futureRoundsForMe > 0 ? futurePointsSum / futureRoundsForMe : 0,
      totalExpectedPoints,
      rank: i + 1,
    });
  }

  ctx.postMessage({
    type: 'done',
    requestId,
    recommendations,
    iterationsRun,
    converged,
    report: reportData,
  } satisfies WorkerOutput);
}
