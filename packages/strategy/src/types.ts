/**
 * Shared types for the group-mode strategy worker.
 *
 * Two boundaries to think about:
 * 1. Main thread → worker: precomputed cost matrices and team metadata
 * 2. Worker → main thread: progress updates and final recommendations
 *
 * Distance computation is done on the main thread (it needs WASM access).
 * The worker only does pure number crunching on the precomputed matrices.
 */

export interface StrategyRecommendation {
  memberId: string;
  memberName: string;
  /** Best distance (km) from this member to the current seed */
  currentDistance: number;
  /** Expected points won this round if we submit this member */
  currentPoints: number;
  /** Expected per-future-round points our other members would average across the remaining rounds */
  expectedFuturePointsPerRound: number;
  /** currentPoints + sum across future rounds. Higher = better. */
  totalExpectedPoints: number;
  /** 1-based rank (1 = top recommendation) */
  rank: number;
}

/**
 * One member's pre-computed cost data. Used by the worker.
 *
 * Note: `poolCosts` is a Float64Array shared across all members of the same
 * team via the parent payload. The worker uses (memberIndex, seedIndex) lookups.
 */
export interface WorkerMember {
  id: string;
  name: string;
  enabled: boolean;
  hasPoints: boolean;
  /** Best distance from this member's points to the current target seed */
  currentDistance: number;
  /**
   * Best distance from this member's points to each seed in the shared pool.
   * Length = `poolSize`. `Infinity` for ineligible members.
   */
  poolDistances: Float64Array;
}

export interface WorkerTeam {
  id: string;
  name: string;
  members: WorkerMember[];
}

export interface WorkerInput {
  /** Caller-supplied id used to filter stale responses */
  requestId: number;
  /** Which team is "mine" — its members will be the candidates */
  myTeamId: string;
  teams: WorkerTeam[];
  /** Number of seeds in the pool (defines `Float64Array.length` for poolDistances) */
  poolSize: number;
  /** How many sampled future games to average over (round-3+ Hungarian model) */
  numFutureSamples: number;
  /** Cap on fictitious-play iterations (depth-1 outer loop) */
  maxIterations: number;
  /**
   * Seed for the worker's PRNG. Holding this constant gives reproducible
   * results; varying it (e.g. on manual recompute) re-rolls the future
   * sampling without re-running the heavier main-thread precompute.
   */
  samplingSeed: number;
  /** Number of top depth-1 candidates to refine via lookahead. 0 = skip phase 2. */
  refinementK: number;
  /** Sampled round-2 seeds per refinement candidate (depth-2/3/4 lookahead) */
  round2Samples: number;
  /** Sampled round-3 seeds per round-2 sample (depth-3+ only) */
  round3Samples: number;
  /** Sampled round-4 seeds per round-3 sample (depth-4 only) */
  round4Samples: number;
  /** Iterations for the inner mini-FP loops (used at every nested round) */
  innerFpIterations: number;
  /**
   * `numFutureSamples` for `hungarianFutureValue` calls inside the depth-2/3/4
   * nests. Lower than the outer numFutureSamples to keep the deeper compute
   * tractable — the inner Hungarian is called many more times.
   */
  innerHungarianSamples: number;
  /**
   * Lookahead depth:
   *   1 = no refinement,
   *   2 = depth-2 (FP @ round 2),
   *   3 = depth-3 (FP @ rounds 2 + 3),
   *   4 = depth-4 (FP @ rounds 2 + 3 + 4)
   */
  lookaheadDepth: 1 | 2 | 3 | 4;
  /**
   * Compute mode:
   *   "deep" — depth-4 nested fictitious play + softmax-weighted enumeration
   *            for round 1. Default; rigorous and strategic.
   *   "monteCarlo" — full-game playthrough simulation with greedy opponents.
   *                  Simpler model, more samples, useful as a sanity check.
   */
  algorithm: StrategyAlgorithm;
}

export type StrategyAlgorithm = 'deep' | 'monteCarlo';

/**
 * Per-team data in the strategy report. `submissionFreqs[m]` is the fraction
 * of phase-1 FP iterations where this team submitted member `m`. `consensusPick`
 * is the mode (-1 if non-competing). `expectedPoints` and `rankDistribution`
 * are computed across the same sampled round-1 games used to average my own
 * candidates' currentPoints.
 */
export interface StrategyReportTeam {
  submissionFreqs: number[];
  /** Best distance (km) per member to the current target. `Infinity` for ineligible. */
  memberDistances: number[];
  consensusPick: number;
  expectedPoints: number;
  rankDistribution: number[];
}

/** Per-my-team-candidate rank histogram across the sampled round-1 games. */
export interface StrategyReportCandidate {
  memberIndex: number;
  rankDistribution: number[];
}

/**
 * One representative game where each opponent plays its consensus pick and I
 * play the top recommendation. Drives the "typical round" view in the modal.
 */
export interface StrategyReportAverageGame {
  submissions: number[];
  ranks: number[];
  points: number[];
}

/**
 * Full strategy report — captures the inputs to the displayed expected-points
 * numbers so the user can inspect why a candidate landed where it did.
 *
 * `teams[t]` is indexed by global team index (matching the order in the
 * worker input), so the JS side can resolve team and member names from the
 * original input.
 */
export interface StrategyReportData {
  teams: StrategyReportTeam[];
  myCandidates: StrategyReportCandidate[];
  averageGame: StrategyReportAverageGame | null;
  myTeamIndex: number;
  numTeamsInField: number;
  numRound1Samples: number;
  iterationsRun: number;
}

export type WorkerOutput =
  | {
      type: 'progress';
      requestId: number;
      /** Which compute phase this update belongs to */
      phase: 'fp' | 'refining';
      /** For fp: iteration number. For refining: candidate index being refined. */
      step: number;
      /** For fp: maxIterations. For refining: total candidates being refined. */
      totalSteps: number;
      /** True if the depth-1 FP loop just stabilized (only meaningful in 'fp' phase) */
      converged: boolean;
    }
  | {
      type: 'done';
      requestId: number;
      recommendations: StrategyRecommendation[];
      iterationsRun: number;
      converged: boolean;
      report: StrategyReportData | null;
    }
  | {
      type: 'error';
      requestId: number;
      error: string;
    };

/** Status reported to the UI by the client wrapper. */
export type StrategyStatus = 'idle' | 'precomputing' | 'iterating' | 'refining' | 'done' | 'error';

export interface StrategyProgress {
  status: StrategyStatus;
  /** Step within the current phase (0-based for setup, 1-based for active work) */
  step: number;
  /** Total steps in the current phase */
  totalSteps: number;
  /** True once the depth-1 FP loop has stabilised (no team changed its pick) */
  converged: boolean;
  /** Iteration count of the most recent successful FP run */
  iterationsRun: number;
  /** Last error message (if status === 'error') */
  error?: string;
}
