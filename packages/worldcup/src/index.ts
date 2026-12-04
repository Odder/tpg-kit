// @tpg-kit/worldcup: the World Cup forecast. Groups into a knockout by Monte Carlo over each
// player's coverage (a distance row over a pool of land seeds), with the standings and the
// official rules, exact matchups, draw luck, strength and form, territory and roster matching
// (D37: the worker's handler and its client are here, the Worker's entry is the app's).
export * from './types';
export * from './api';
export * from './standings';
export * from './simulate';
export * from './matching';
export * from './matrix';
export * from './analytics';
export * from './territory';
export { createWorldCupHandler, type WorldCupPost, type WorkerRequest, type WorkerResponse } from './worker';
export { createWorldCupClient, type WorldCupClient, type WorkerLike } from './client';
