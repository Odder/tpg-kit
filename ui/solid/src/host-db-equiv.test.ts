// host-db's equivalence corpus (packages/host-db/src/equiv.test-utils.ts) with the real adapter as
// a third subject. host-db runs it against the engine and the stand-in. In the recording the view
// was a Solid store, on Solid's browser build, with a deep-tracking createComputed per tab for
// `seen` (every view a computation saw) and `statusSeen`. Here the same computations read this
// adapter's store and signal, so the digests match only if the store takes each publish in one
// batch (a half-applied view would be one more `seen`), ends every step as the recorded store did
// (in the corpus's canonical form) and the status signal moves as recorded.
// Every snapshot is frozen before the adapter sees it.
import * as hostDb from '@tpg-kit/host-db';
import { IDBFactory } from 'fake-indexeddb';
import { createEffect, createRoot, flush } from 'solid-js';
import { describe, expect, it } from 'vitest';
import { recording } from '../../../tooling/vitest/goldens.test-utils';
import golden from '../../../packages/host-db/src/__fixtures__/host-db-golden.json';
import {
  canonView,
  runRecorded,
  type Subject,
  type SubjectOptions,
  type SubjectTab,
  type Summary,
  summarize,
} from '../../../packages/host-db/src/equiv.test-utils';
import { createHostDbStore } from './host-db-store';
import { freezeEverything } from './host-db-tab.test-utils';

function openSolid(o: SubjectOptions): SubjectTab {
  const engine = hostDb.createHostDb<hostDb.CtxRecordBase, hostDb.GlobalRecordBase>({
    backend: o.backend as hostDb.Backend,
    channel: o.channel,
    commands: o.commands,
    finalize: o.finalize,
    defaultGlobal: o.defaultGlobal,
    isHidden: o.isHidden,
    onNotice: o.onNotice,
    onContextDeleted: o.onContextDeleted,
    tabId: o.tabId,
  });
  freezeEverything(engine);
  const tab = createHostDbStore(engine);
  const dispose = createRoot((dispose) => {
    createEffect(
      () => canonView(tab.state),
      (view) => void o.onSnapshot(view),
    );
    createEffect(
      () => canonView(tab.status()),
      (status) => void o.onStatus(status),
    );
    return dispose;
  });
  // Solid runs its effects at a flush. The corpus has one observation per publish, so the tab
  // flushes at once and after every publish the adapter took in (in the app, the flush is Solid's
  // own, a microtask later, and several publishes may reach an effect as one).
  flush();
  engine.view.subscribe(() => flush());
  engine.status.subscribe(() => flush());
  return {
    ready: tab.ready,
    edit: (list, editOpts) => tab.edit(list as hostDb.Op[], editOpts),
    command: (name, args, keys) => tab.command(name, args, keys),
    flush: () => tab.flush(),
    checkFreshness: () => tab.checkFreshness(),
    close: () => {
      dispose();
      tab.close();
    },
    view: () => tab.state,
    status: () => tab.status(),
  };
}

const { set, patch, insert, upsert, ensure, remove, move, addValue, removeValue } = hostDb;

async function openIdb(factory: IDBFactory): Promise<hostDb.Backend> {
  const backend = await hostDb.openIdbBackend(factory);
  if (!backend) throw new Error("fake-indexeddb didn't open");
  return backend;
}

const subject: Subject = {
  ops: { set, patch, insert, upsert, ensure, remove, move, addValue, removeValue },
  Conflict: hostDb.Conflict,
  open: openSolid,
  memory() {
    const shared = hostDb.createMemoryShared();
    return { shared, backend: () => hostDb.memoryBackend(shared) };
  },
  async idb() {
    const factory = new IDBFactory();
    return {
      backend: () => openIdb(factory),
      async readAll() {
        const b = await openIdb(factory);
        try {
          return await b.readAll();
        } finally {
          b.close();
        }
      },
    };
  },
};

const scenarios: Record<string, Summary> = golden.scenarios;

// packages/host-db's equiv.test.ts records the corpus; this one compares with it.
describe.skipIf(recording())('the Solid adapter matches the recorded corpus', () => {
  it('has the whole corpus', () => {
    expect(Object.keys(scenarios)).toHaveLength(80);
  });
  it.each(Object.keys(scenarios))('%s', async (key) => {
    const [kind, seed] = key.split(' ');
    const trace = await runRecorded(subject, Number(seed), kind as 'memory' | 'idb');
    expect(summarize(trace)).toEqual(scenarios[key]);
  });
});
