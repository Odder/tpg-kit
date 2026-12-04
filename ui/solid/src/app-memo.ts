import { createMemo, createRoot } from 'solid-js';

/**
 * createMemo for derived state at the top of a store module, living as long
 * as the app. A bare createMemo there has no owner, so Solid warns that it
 * "will never be disposed"; this gives it a root of its own, never disposed
 * on purpose. Same arguments and types as createMemo.
 */
export const appMemo = ((...args: unknown[]) => createRoot(() => (createMemo as (...a: unknown[]) => unknown)(...args))) as typeof createMemo;
