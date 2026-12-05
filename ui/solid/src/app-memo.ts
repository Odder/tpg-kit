import { createMemo, runWithOwner } from 'solid-js';

/**
 * createMemo for derived state at the top of a store module, living as long as the app. It's made
 * with no owner, on purpose: a memo made under one (a component, a `createRoot`, which since Solid 2
 * belongs to the owner it's made in) stops with it. Same arguments and types as createMemo.
 */
export const appMemo = ((...args: unknown[]) => runWithOwner(null, () => (createMemo as (...a: unknown[]) => unknown)(...args))) as typeof createMemo;
