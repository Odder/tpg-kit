// biome-ignore-all lint/suspicious/noExplicitAny: one Subject drives the engine and the Solid-shaped double, whose records and commands are untyped
// E1: the engine against its recording. For each seeded two-tab scenario of equiv.test-utils.ts
// (40 seeds, on the memory backend and on fake-indexeddb with a connection per tab), the digests of
// what came out must equal the recorded ones (__fixtures__/host-db-golden.json): the stored records
// after every step, exactly; the
// notices; every command's outcome and refusal; the flush results; the statuses; the views at
// every step end; and every distinct snapshot published, in order.
//
// Two subjects: the engine read through its Readables, and the Solid-shaped double db.test.ts uses
// (solid-double.test-utils.ts), read through its live `state` and `status()`.
import { IDBFactory } from 'fake-indexeddb';
import { describe, expect, it } from 'vitest';
import { goldenRecorder, recording } from '../../../tooling/vitest/goldens.test-utils';
import golden from './__fixtures__/host-db-golden.json';
import { createMemoryShared, memoryBackend, openIdbBackend } from './backend';
import { Conflict, createHostDb, type HostDbOptions } from './db';
import { canonView, runRecorded, type Subject, type SubjectOptions, type SubjectTab, type Summary, summarize } from './equiv.test-utils';
import * as ops from './ops';
import type { Op } from './ops';
import { createHostDb as createDouble } from './solid-double.test-utils';

const options = (o: SubjectOptions): HostDbOptions<any, any> => ({
  backend: o.backend as HostDbOptions<any, any>['backend'],
  channel: o.channel,
  commands: o.commands,
  finalize: o.finalize,
  defaultGlobal: o.defaultGlobal,
  isHidden: o.isHidden,
  onNotice: o.onNotice,
  onContextDeleted: o.onContextDeleted,
  tabId: o.tabId,
});

function openEngine(o: SubjectOptions): SubjectTab {
  const db = createHostDb<any, any>(options(o));
  o.onSnapshot(canonView(db.view.get()));
  o.onStatus(canonView(db.status.get()));
  db.view.subscribe((v) => o.onSnapshot(canonView(v)));
  db.status.subscribe((s) => o.onStatus(canonView(s)));
  return {
    ready: db.ready,
    edit: (list, editOpts) => db.edit(list as Op[], editOpts),
    command: (name, args, keys) => db.command(name, args, keys),
    flush: () => db.flush(),
    checkFreshness: () => db.checkFreshness(),
    close: () => db.close(),
    view: () => db.view.get(),
    status: () => db.status.get(),
  };
}

function openDouble(o: SubjectOptions): SubjectTab {
  const tab = createDouble<any, any>(options(o));
  o.onSnapshot(canonView(tab.state));
  o.onStatus(canonView(tab.status()));
  tab.engine.view.subscribe(() => o.onSnapshot(canonView(tab.state)));
  tab.engine.status.subscribe(() => o.onStatus(canonView(tab.status())));
  return {
    ready: tab.ready,
    edit: (list, editOpts) => tab.edit(list as Op[], editOpts),
    command: (name, args, keys) => tab.command(name, args, keys),
    flush: () => tab.flush(),
    checkFreshness: () => tab.checkFreshness(),
    close: () => tab.close(),
    view: () => tab.state,
    status: () => tab.status(),
  };
}

const subject = (mode: 'engine' | 'double'): Subject => ({
  ops,
  Conflict,
  open: mode === 'engine' ? openEngine : openDouble,
  memory() {
    const shared = createMemoryShared();
    return { shared, backend: () => memoryBackend(shared) };
  },
  async idb() {
    const factory = new IDBFactory();
    return {
      backend: async () => (await openIdbBackend(factory))!,
      async readAll() {
        const b = (await openIdbBackend(factory))!;
        try {
          return await b.readAll();
        } finally {
          b.close();
        }
      },
    };
  },
});

const scenarios: Record<string, Summary> = golden.scenarios;
/** The engine records the scenarios (the double, compared with them, sits a recording out); `about` stays as written. */
const recorder = goldenRecorder(import.meta.url, './__fixtures__/host-db-golden.json', {
  ids: Object.keys(scenarios),
  format: { build: (recorded, p, committed) => ({ about: (committed as typeof golden).about, ...p, scenarios: Object.fromEntries(recorded) }) },
  recordedWith: ['solid-js', 'fake-indexeddb', 'vitest'],
});

describe.each(['engine', 'double'] as const)('the %s matches the recording', (mode) => {
  (mode === 'double' && recording() ? it.skip : it).each(Object.keys(scenarios))('%s', async (key) => {
    const [kind, seed] = key.split(' ');
    const trace = await runRecorded(subject(mode), Number(seed), kind as 'memory' | 'idb');
    const got = summarize(trace);
    if (recorder.record(key, got)) return;
    expect(got).toEqual(scenarios[key]);
  });
});

it.skipIf(recording())('the corpus reaches every step and notice kind it was built for', () => {
  const all = Object.values(scenarios);
  expect(Object.keys(scenarios)).toHaveLength(80);
  expect([...new Set(all.flatMap((s) => s.noticeKinds))].sort()).toEqual(['deleted-cb', 'dropped', 'error', 'outdated']);
  expect([...new Set(all.flatMap((s) => s.stepKinds))].sort()).toEqual([
    'advance',
    'bump',
    'bump-not-plain',
    'create',
    'delete',
    'deliver',
    'edit',
    'failNext',
    'flush',
    'fresh',
    'half',
    'hide',
    'lockIf',
    'newer-build',
    'renamePlayer',
    'replace',
    'show',
    'ticks',
  ]);
});
