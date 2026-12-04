// @tpg-kit/strategy: the closest-mode group strategy (where my team should submit, given the
// field). The calling side prepares the input (precompute) and runs it through a client; the
// Worker the app writes routes messages to the handler, which runs geo-wasm's kernel (D37).
export { createStrategyClient, type StrategyClient, type StrategyClientCallbacks, type WorkerLike } from './client';
export { buildSeedPool, precomputeWorkerInput, type PrecomputeOptions } from './precompute';
export { createStrategyHandler, type StrategyKernels } from './strategyWorker';
export type {
  StrategyAlgorithm,
  StrategyProgress,
  StrategyRecommendation,
  StrategyReportAverageGame,
  StrategyReportCandidate,
  StrategyReportData,
  StrategyReportTeam,
  StrategyStatus,
  WorkerInput,
  WorkerMember,
  WorkerOutput,
  WorkerTeam,
} from './types';
