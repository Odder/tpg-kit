// @tpg-kit/bracket: a single-elimination tournament read off Challonge's embed page, built into a
// tree and forecast exactly (no simulation), with draw luck, match leverage, the seeding and
// results reads, who the signed-in user is, and the tournament registry with its page meta
// (D37: the worker's handler and its client are here, the Worker's entry is the app's).
export * from './types';
export * from './challonge';
export * from './bracket';
export * from './forecast';
export * from './luck';
export * from './analysis';
export * from './me';
export * from './targets';
export { tournamentPageDescription, tournamentPageTitle, tournamentPageUrl } from './page-meta';
export { createBracketHandler, type BracketPost, type BracketWorkerRequest, type BracketWorkerResponse } from './worker';
export { createBracketClient, type BracketClient, type PairwiseResult, type WorkerLike } from './client';
