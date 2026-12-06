import { createMemo, createRoot, runWithOwner } from 'solid-js';

/**
 * createMemo for derived state at the top of a store module, living as long as the app. Same
 * arguments and types as createMemo.
 *
 * It gets a root of its own, detached from wherever it's made and never disposed:
 * - detached (`runWithOwner(null, …)`), because since Solid 2 a root belongs to the owner it's made
 *   in, and a memo made under a component would stop with it;
 * - a root, because a memo with no owner at all is dropped whenever nobody observes it: it
 *   computes again for the next page that reads it, and on every read from a handler.
 */
export const appMemo = ((...args: unknown[]) =>
  runWithOwner(null, () => createRoot(() => (createMemo as (...a: unknown[]) => unknown)(...args)))) as typeof createMemo;
