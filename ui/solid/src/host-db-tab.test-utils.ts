/**
 * host-db's db tests through the REAL Solid adapter. host-db runs them against
 * solid-double.test-utils.ts, a stand-in for this adapter with no Solid in it; host-db-db.test.ts
 * runs the same file with this module in the stand-in's place (vi.mock). Same exports, same
 * shape: `createHostDb(opts)` is `createHostDbStore` over a new engine. Every snapshot that engine
 * publishes, and every status, is deep-frozen before the adapter sees it, so a write into one
 * throws (ES modules are strict) and fails the test it happens in. (Freezing can't show that the
 * store never HOLDS a snapshot's object: Solid's unwrap copies a frozen object it's given. The
 * unfrozen test in host-db-store.test.ts covers that.)
 */
import { createHostDb as createEngine, type CtxRecordBase, type GlobalRecordBase, type HostDb as Engine, type HostDbOptions } from '@tpg-kit/host-db';
// Type only: the contract this module must meet, checked by the compiler below.
import type * as StandIn from '../../../packages/host-db/src/solid-double.test-utils';
import { expect } from 'vitest';
import { createHostDbStore, type HostDbStore } from './host-db-store';

export {
  CHANNEL_NAME,
  type ChannelLike,
  type CommandContext,
  type CommandFn,
  Conflict,
  type CtxRecordBase,
  type DbRoot,
  type DbStatus,
  type GlobalRecordBase,
  type HostDbOptions,
  type IndexRecord,
  type Notice,
  SCHEMA,
} from '@tpg-kit/host-db';

/** The adapter's tab, under the type name the stand-in exports. */
export type HostDb<C extends CtxRecordBase, G extends GlobalRecordBase> = HostDbStore<C, G>;

/** The tests that opened a tab through the real adapter (full names), so a test can check it was used. */
export const openedBy = new Set<string>();

/** Freezes `value` and everything in it. A node already frozen was frozen with what it holds. */
export function deepFreeze(value: unknown): void {
  if (value === null || typeof value !== 'object' || Object.isFrozen(value)) return;
  Object.freeze(value);
  for (const key of Object.keys(value)) deepFreeze((value as Record<string, unknown>)[key]);
}

/**
 * Freezes every snapshot and status `engine` hands out: the current ones now, and each new one
 * as it's published. Call it before anything else subscribes, so they see frozen values only.
 */
export function freezeEverything<C extends CtxRecordBase, G extends GlobalRecordBase>(engine: Engine<C, G>): void {
  deepFreeze(engine.view.get());
  deepFreeze(engine.status.get());
  engine.view.subscribe(deepFreeze);
  engine.status.subscribe(deepFreeze);
}

/** The stand-in's `createHostDb`, made of the engine and the real adapter. */
export const createHostDb: typeof StandIn.createHostDb = <C extends CtxRecordBase, G extends GlobalRecordBase>(opts: HostDbOptions<C, G>): HostDb<C, G> => {
  const engine = createEngine<C, G>(opts);
  freezeEverything(engine);
  openedBy.add(expect.getState().currentTestName ?? '(outside a test)');
  return createHostDbStore(engine);
};
