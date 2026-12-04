/**
 * A stand-in for the Solid adapter (@tpg-kit/solid), with no Solid in it. db.test.ts is written
 * against a tab that hands out `state` (a Solid store) and `status()` (a Solid signal). This
 * gives it that shape over the engine's Readables, so db.test.ts runs against the engine:
 *
 *   - `state` is live: every property read goes to the engine's newest snapshot, so
 *     `tab.state.ctx.x.config.season` reads what the view holds now, as a Solid store does.
 *   - `status()` is the engine's newest status.
 *   - Everything else is the engine's own method, unchanged.
 *
 * What a real Solid adapter adds (one Solid batch per engine publish, reconcile by identity,
 * unwrapping proxies before `edit` and `command`) is for its own tests in @tpg-kit/solid. The
 * engine's side of that contract is pinned in contract.test.ts.
 */
import {
  createHostDb as createEngine,
  type CtxRecordBase,
  type DbRoot,
  type DbStatus,
  type HostDb as EngineHostDb,
  type GlobalRecordBase,
  type HostDbOptions,
} from './db';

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
} from './db';

/** The Solid-shaped tab: `state` and `status()` instead of the engine's Readables. */
export interface HostDb<C extends CtxRecordBase, G extends GlobalRecordBase> extends Omit<EngineHostDb<C, G>, 'view' | 'status'> {
  readonly state: DbRoot<C, G>;
  readonly status: () => DbStatus;
  /** The engine underneath. */
  readonly engine: EngineHostDb<C, G>;
}

const readOnly = (): never => {
  throw new Error('the view is read-only: change it through edit or command');
};

export function createHostDb<C extends CtxRecordBase, G extends GlobalRecordBase>(opts: HostDbOptions<C, G>): HostDb<C, G> {
  const engine = createEngine<C, G>(opts);
  const now = () => engine.view.get() as unknown as Record<PropertyKey, unknown>;
  const state = new Proxy({} as DbRoot<C, G>, {
    get: (_target, key) => now()[key],
    has: (_target, key) => key in now(),
    ownKeys: () => Reflect.ownKeys(now()),
    getOwnPropertyDescriptor: (_target, key) => {
      const d = Reflect.getOwnPropertyDescriptor(now(), key);
      return d && { ...d, configurable: true };
    },
    set: readOnly,
    deleteProperty: readOnly,
    defineProperty: readOnly,
  });
  return {
    engine,
    state,
    status: () => engine.status.get(),
    ready: engine.ready,
    edit: (ops, editOpts) => engine.edit(ops, editOpts),
    command: (name, args, keys) => engine.command(name, args, keys),
    flush: () => engine.flush(),
    checkFreshness: () => engine.checkFreshness(),
    readCommitted: (keys) => engine.readCommitted(keys),
    close: () => engine.close(),
  };
}
