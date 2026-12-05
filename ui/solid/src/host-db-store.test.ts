import { createReadable } from '@tpg-kit/base';
import {
  createHostDb as createEngine,
  createMemoryShared,
  type DbRoot,
  type DbStatus,
  type HostDb,
  insert,
  memoryBackend,
  move,
  type Notice,
  remove,
  set,
  upsert,
} from '@tpg-kit/host-db';
import { $PROXY, createEffect, createMemo, createRoot, createStore, flush, snapshot } from 'solid-js';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createHostDbStore } from './host-db-store';
import { deepFreeze, freezeEverything } from './host-db-tab.test-utils';

interface Team {
  id: string;
  name?: string;
}
interface Ctx {
  id: string;
  schema: number;
  epoch: number;
  rev: number;
  config: { name: string; season?: number; notes?: string; teams: Team[]; teamCount?: number; rounds?: unknown[] };
}
interface Glob {
  schema: number;
  rev: number;
  players: { id: string; nickname?: string }[];
}

/** A view of any shape, for the walk over arbitrary snapshots. */
// biome-ignore lint/suspicious/noExplicitAny: snapshots of any shape
type Root = DbRoot<any, any>;

const ctxRecord = (id: string, extra: Partial<Ctx['config']> = {}): Ctx => ({
  id,
  schema: 1,
  epoch: 0,
  rev: 0,
  config: { name: id.toUpperCase(), teams: [], ...extra },
});
const C = (id: string, ...p: (string | { id: string })[]) => ['ctx', id, 'config', ...p];

/** The canonical form the corpus uses: keys sorted, undefined-valued keys left out. */
const canon = (v: unknown): string =>
  JSON.stringify(v, (_k, x) =>
    x && typeof x === 'object' && !Array.isArray(x)
      ? Object.fromEntries(
          Object.keys(x)
            .sort()
            .map((k) => [k, x[k]]),
        )
      : x,
  );

const open: { close(): void }[] = [];
afterEach(() => {
  for (const t of open.splice(0)) t.close();
  vi.restoreAllMocks();
});

/**
 * A computation that runs `compute` again whenever what it read changes: an effect with nothing to
 * apply. Like every effect it runs at a flush: first at the next one, then once per flush that
 * changed what it read.
 */
const watch = (compute: () => void) => createEffect(compute, () => {});

/**
 * An engine on a memory backend and the adapter over it. Every snapshot is frozen before the
 * adapter sees it, unless `watch` is given: then each one is handed to `watch` instead, unfrozen.
 *
 * Solid shows a write at its next flush, so the tab flushes after every publish (view or status)
 * the adapter took in, unless `settle` is false: a test then reads the store, and counts runs,
 * publish by publish. In the app the flush is Solid's own, a microtask later.
 */
async function openTab(
  opts: {
    shared?: ReturnType<typeof createMemoryShared>;
    notices?: Notice[];
    tabId?: string;
    watch?: (snapshot: DbRoot<Ctx, Glob>) => void;
    settle?: boolean;
  } = {},
) {
  const engine = createEngine<Ctx, Glob>({
    backend: memoryBackend(opts.shared ?? createMemoryShared()),
    defaultGlobal: () => ({ schema: 1, rev: 0, players: [] }),
    finalize: (rec) => {
      if (rec.config.teamCount !== rec.config.teams.length) rec.config.teamCount = rec.config.teams.length;
    },
    onNotice: (n) => opts.notices?.push(n),
    tabId: opts.tabId ?? 'A',
  });
  if (opts.watch) {
    opts.watch(engine.view.get());
    engine.view.subscribe(opts.watch);
  } else freezeEverything(engine);
  const db = createHostDbStore(engine);
  open.push(db);
  if (opts.settle !== false) {
    engine.view.subscribe(() => flush());
    engine.status.subscribe(() => flush());
  }
  await db.ready;
  return db;
}

/** Every object in `v`, once each. */
function nodesOf(v: unknown, into = new Set<object>()): Set<object> {
  if (v && typeof v === 'object' && !into.has(v)) {
    into.add(v);
    for (const x of Object.values(v)) nodesOf(x, into);
  }
  return into;
}

/**
 * Counts, per engine publish, how many times `run` ran while the adapter took it in. Subscribes
 * after the adapter, so each count is the runs that publish caused.
 */
function perPublish(engine: Pick<HostDb<Ctx, Glob>, 'view'>, runs: () => number) {
  const counts: number[] = [];
  let last = runs();
  const stop = engine.view.subscribe(() => {
    counts.push(runs() - last);
    last = runs();
  });
  open.push({ close: stop });
  return counts;
}

describe('createHostDbStore', () => {
  it('starts from the view and follows it', async () => {
    const db = await openTab();
    await db.command('$create', { record: ctxRecord('x') }, ['ctx:x']);
    expect(db.state.ctx.x.config.name).toBe('X');
    db.edit([set(C('x', 'season'), 3)]);
    expect(db.state.ctx.x.config.season).toBe(3); // at the flush after the publish
    expect(canon(db.state)).toBe(canon(db.engine.view.get()));
    await db.flush();
    expect(canon(db.state)).toBe(canon(db.engine.view.get()));
    // A second adapter over the same engine starts where the engine is.
    const again = createHostDbStore(db.engine);
    expect(canon(again.state)).toBe(canon(db.engine.view.get()));
  });

  it('runs a computation once per engine publish, whatever the publish holds', async () => {
    const db = await openTab();
    await db.command('$create', { record: ctxRecord('x') }, ['ctx:x']);
    await db.command('$create', { record: ctxRecord('y') }, ['ctx:y']);
    let deep = 0;
    let memoRuns = 0;
    let effectRuns = 0;
    const dispose = createRoot((dispose) => {
      watch(() => {
        canon(db.state); // reads every node
        deep++;
      });
      const m = createMemo(() => {
        memoRuns++;
        return canon(db.state.ctx);
      });
      createEffect(m, () => {
        effectRuns++;
      });
      return dispose;
    });
    flush();
    const counts = perPublish(db.engine, () => deep);
    const snapshots: string[] = [canon(db.engine.view.get())];
    const stop = db.engine.view.subscribe((v) => snapshots.push(canon(v)));
    const [d0, m0, e0] = [deep, memoRuns, effectRuns];

    // Three ops in one edit, plus the derived field finalize keeps: one publish, one run.
    db.edit([set(C('x', 'season'), 1), set(C('x', 'notes'), 'n'), insert(C('x', 'teams'), { id: 't1', name: 'one' })]);
    expect(counts).toEqual([1]);
    expect([deep, memoRuns, effectRuns]).toEqual([d0 + 1, m0 + 1, e0 + 1]);

    // Then a burst of edits, a save, a command and its aftermath.
    for (let i = 0; i < 5; i++) db.edit([set(C('y', 'season'), i)]);
    await db.flush();
    await db.command('$create', { record: ctxRecord('z') }, ['ctx:z']);
    await db.command('$delete', { id: 'y' }, ['ctx:y']);
    stop();
    expect(counts.length).toBe(snapshots.length - 1);
    // Never more than one run per publish, and exactly one when the view changed (in the
    // store's terms: keys sorted, undefined-valued keys dropped).
    const changed = snapshots.slice(1).map((s, i) => (s === snapshots[i] ? 0 : 1));
    expect(counts).toEqual(changed);
    expect(changed.filter(Boolean).length).toBeGreaterThan(8);
    expect(deep - d0).toBe(changed.filter(Boolean).length);
    dispose();
  });

  it('runs nothing that reads only an untouched record, or an untouched part of one', async () => {
    const db = await openTab();
    await db.command('$create', { record: ctxRecord('x') }, ['ctx:x']);
    await db.command('$create', { record: ctxRecord('y') }, ['ctx:y']);
    db.edit([insert(C('x', 'teams'), { id: 't1', name: 'one' }), insert(C('x', 'teams'), { id: 't2', name: 'two' })]);
    await db.flush();
    const runs = { y: 0, global: 0, season: 0, teams: 0, t1: 0, t2: 0 };
    const dispose = createRoot((dispose) => {
      watch(() => {
        canon(db.state.ctx.y);
        runs.y++;
      });
      watch(() => {
        canon(db.state.global);
        runs.global++;
      });
      watch(() => {
        void db.state.ctx.x?.config.season;
        runs.season++;
      });
      watch(() => {
        void db.state.ctx.x?.config.teams.length;
        runs.teams++;
      });
      const team = (id: string) => db.state.ctx.x?.config.teams.find((t) => t.id === id);
      const t1 = createMemo(() => team('t1'));
      const t2 = createMemo(() => team('t2'));
      watch(() => {
        void t1()?.name;
        runs.t1++;
      });
      watch(() => {
        void t2()?.name;
        runs.t2++;
      });
      return dispose;
    });
    flush();
    const before = { ...runs };
    db.edit([set(C('x', 'season'), 4)]);
    expect(runs).toEqual({ ...before, season: before.season + 1 });
    db.edit([set(C('x', 'teams', { id: 't2' }, 'name'), 'TWO')]);
    expect(runs).toEqual({ ...before, season: before.season + 1, t2: before.t2 + 1 });
    // A move keeps each team's own node (reconcile is keyed by id): nobody reading a name runs.
    const t1Node = db.state.ctx.x.config.teams[0];
    db.edit([move(C('x', 'teams', { id: 't1' }), { id: 't2' })]);
    expect(db.state.ctx.x.config.teams.map((t) => t.id)).toEqual(['t2', 't1']);
    expect(db.state.ctx.x.config.teams[1]).toBe(t1Node);
    expect(runs).toEqual({ ...before, season: before.season + 1, t2: before.t2 + 1 });
    await db.flush(); // the save's aftermath moves the index and the record's rev only
    expect(runs.y).toBe(before.y);
    expect(runs.global).toBe(before.global);
    db.edit([upsert(['global', 'players'], { id: 'p1' }, { id: 'p1', nickname: 'player-a' })]);
    expect(runs.global).toBe(before.global + 1);
    expect(runs.y).toBe(before.y);
    dispose();
  });

  it('takes in frozen snapshots: nothing tries to write into one', async () => {
    // freezeEverything froze every snapshot before the adapter saw it: a write would throw.
    const shared = createMemoryShared();
    const a = await openTab({ shared, tabId: 'A' });
    const b = await openTab({ shared, tabId: 'B' });
    await a.command('$create', { record: ctxRecord('x') }, ['ctx:x']);
    await a.command('$create', { record: ctxRecord('y') }, ['ctx:y']);
    for (let i = 0; i < 12; i++) {
      a.edit([insert(C('x', 'teams'), { id: `t${i}`, name: `team-${i}` }), set(C('x', 'season'), i)]);
      if (i % 3 === 0) a.edit([remove(C('x', 'teams', { id: `t${i}` }))]);
      if (i % 4 === 1) a.edit([move(C('x', 'teams', { id: `t${i}` }), null)]);
    }
    await a.flush();
    await b.checkFreshness(); // B re-reads what A saved
    await b.command('$replace', { record: ctxRecord('x', { name: 'X again', season: 9 }) }, ['ctx:x']);
    await b.command('$delete', { id: 'y' }, ['ctx:y']);
    await a.checkFreshness();
    for (const db of [a, b]) expect(canon(db.state)).toBe(canon(db.engine.view.get()));
    expect(a.state.ctx.y).toBeUndefined();
    expect(a.state.ctx.x.config).toMatchObject({ name: 'X again', season: 9, teams: [] });
  });

  it('never writes into an engine snapshot, and never holds one (unfrozen)', async () => {
    // Here the snapshots stay unfrozen, as they are in the app, and each is compared afterwards
    // with a copy taken when it was published: same content, and none of Solid's (symbol-keyed)
    // bookkeeping on any node. And no node of the store is a snapshot's: the store knows a node
    // by the object it came from, so it takes in copies (host-db-store.ts, `own`).
    const published: [DbRoot<Ctx, Glob>, DbRoot<Ctx, Glob>][] = [];
    const record = (s: DbRoot<Ctx, Glob>) => published.push([s, structuredClone(s)]);
    const shared = createMemoryShared();
    const a = await openTab({ shared, tabId: 'A', watch: record });
    const b = await openTab({ shared, tabId: 'B', watch: record });
    const readers = createRoot((dispose) => {
      watch(() => canon(a.state)); // read (and so wrap and track) every node
      watch(() => canon(b.state));
      return dispose;
    });
    flush();
    await a.command('$create', { record: ctxRecord('x') }, ['ctx:x']);
    await a.command('$create', { record: ctxRecord('y') }, ['ctx:y']);
    for (let i = 0; i < 12; i++) {
      a.edit([insert(C('x', 'teams'), { id: `t${i}`, name: `team-${i}` }), set(C('x', 'season'), i)]);
      if (i % 3 === 0) a.edit([remove(C('x', 'teams', { id: `t${i}` }))]);
      if (i % 4 === 1) a.edit([move(C('x', 'teams', { id: `t${i}` }), null)]);
    }
    a.edit([upsert(['global', 'players'], { id: 'p1' }, { id: 'p1', nickname: 'player-a' })]);
    await a.flush();
    await b.checkFreshness();
    b.edit([set(C('x', 'teams', { id: 't1' }, 'name'), 'renamed'), set(C('y', 'notes'), 'from B')]);
    await b.command('$replace', { record: ctxRecord('x', { name: 'X again', season: 9 }) }, ['ctx:x']);
    await b.flush();
    await a.checkFreshness();
    readers();
    expect(published.length).toBeGreaterThan(20);
    for (const [snapshot, copy] of published) {
      expect(snapshot).toStrictEqual(copy);
      for (const node of nodesOf(snapshot)) expect(Object.getOwnPropertySymbols(node)).toEqual([]);
    }
    for (const db of [a, b]) {
      expect(canon(db.state)).toBe(canon(db.engine.view.get()));
      const snapshotNodes = new Set(published.flatMap(([s]) => [...nodesOf(s)]));
      expect([...nodesOf(snapshot(db.state))].filter((n) => snapshotNodes.has(n))).toEqual([]);
    }
  });

  it('an edit costs what it changed: nothing else is copied', async () => {
    const db = await openTab();
    const big = Array.from({ length: 50 }, (_, i) => ({
      id: `r${i}`,
      cells: [
        [i, i + 1],
        [i + 2, i + 3],
      ],
    }));
    await db.command('$create', { record: ctxRecord('x', { rounds: big }) }, ['ctx:x']);
    await db.command('$create', { record: ctxRecord('y') }, ['ctx:y']);
    const clone = vi.spyOn(globalThis, 'structuredClone');
    db.edit([set(C('x', 'rounds', { id: 'r7' }, 'name'), 'seven')]);
    db.edit([set(C('x', 'rounds', { id: 'r9' }, 'cells'), [[0, 0]])]);
    const nodes = new Set<unknown>();
    const collect = (v: unknown) => {
      if (v && typeof v === 'object' && !nodes.has(v)) {
        nodes.add(v);
        for (const x of Object.values(v)) collect(x);
      }
    };
    collect(db.engine.view.get());
    const copied = clone.mock.calls.map(([v]) => v).filter((v) => nodes.has(v));
    // The only snapshot node the adapter copied is the new `cells` (the engine copies the
    // edit's value itself, which isn't a snapshot node). Not the record, not `rounds`, not r9.
    const cells = ((db.engine.view.get().ctx.x.config.rounds ?? [])[9] as { cells: unknown }).cells;
    expect(copied).toHaveLength(1);
    expect(copied[0]).toBe(cells);
    clone.mockRestore();
    expect(canon(db.state)).toBe(canon(db.engine.view.get()));
  });

  it("takes a plain snapshot of Solid's proxies before edit and command; the engine on its own refuses them", async () => {
    const [store, setStore] = createStore({
      team: { id: 't9', name: 'nine' },
      sel: { id: 't9' },
      teams: [{ id: 'ta', name: 'a' }],
      args: { record: ctxRecord('w') },
    });
    // The engine alone: a proxy isn't plain data.
    const notices: Notice[] = [];
    const engine = createEngine<Ctx, Glob>({
      backend: memoryBackend(createMemoryShared()),
      defaultGlobal: () => ({ schema: 1, rev: 0, players: [] }),
      onNotice: (n) => notices.push(n),
    });
    open.push(engine);
    await engine.ready;
    await engine.command('$create', { record: ctxRecord('x') }, ['ctx:x']);
    engine.edit([insert(C('x', 'teams'), store.team)]);
    expect(notices.map((n) => n.kind)).toEqual(['error']);
    await expect(engine.command('$create', store.args, ['ctx:w'])).rejects.toThrow();

    // Through the adapter, every part of an op, and a command's args, arrive plain.
    const adapterNotices: Notice[] = [];
    const db = await openTab({ notices: adapterNotices });
    const seen: unknown[] = [];
    const realEdit = db.engine.edit;
    vi.spyOn(db.engine, 'edit').mockImplementation((ops, opts) => {
      seen.push(...ops);
      realEdit(ops, opts);
    });
    await db.command('$create', store.args, ['ctx:w']);
    await db.command('$create', { record: ctxRecord('x') }, ['ctx:x']);
    db.edit([
      insert(C('x', 'teams'), store.team),
      insert(C('x', 'teams'), { id: 'tb', name: 'b' }, store.sel), // `after` from a store
      upsert(C('x', 'teams'), store.sel, { ...store.team, name: 'NINE' }), // `match` from a store
      set(['ctx', 'x', 'config', 'teams', store.sel, 'name'], 'Nine'), // a selector from a store
      set(C('x', 'notes'), { list: store.teams } as unknown as string), // proxies nested in a value
    ]);
    expect(adapterNotices).toEqual([]);
    const isProxy = (v: unknown): boolean =>
      !!v && typeof v === 'object' && ((v as Record<symbol, unknown>)[$PROXY] !== undefined || Object.values(v).some(isProxy));
    expect(isProxy(store.team)).toBe(true); // the check sees a proxy when there is one
    expect(seen.some(isProxy)).toBe(false);
    expect(() => structuredClone(seen)).not.toThrow();
    expect(db.state.ctx.w.config.name).toBe('W');
    expect(db.state.ctx.x.config.teams).toEqual([
      { id: 't9', name: 'Nine' },
      { id: 'tb', name: 'b' },
    ]);
    // The queued edits keep their selectors as they were: a later change to the store they came
    // from doesn't change what they address when they are saved.
    setStore((s) => {
      s.sel.id = 'tb';
    });
    flush();
    await db.flush();
    const saved = (await db.readCommitted(['ctx:x'])).get('ctx:x') as Ctx;
    expect(saved.config.teams).toEqual([
      { id: 't9', name: 'Nine' },
      { id: 'tb', name: 'b' },
    ]);
  });

  it('turns status into a signal that runs once per status publish', async () => {
    const shared = createMemoryShared();
    const db = await openTab({ shared });
    await db.command('$create', { record: ctxRecord('x') }, ['ctx:x']);
    const seen: DbStatus[] = [];
    const dispose = createRoot((dispose) => {
      createEffect(db.status, (s) => void seen.push(s));
      return dispose;
    });
    flush();
    const published: DbStatus[] = [];
    const stop = db.engine.status.subscribe((s) => published.push(s));
    shared.failNext = Object.assign(new Error('full'), { name: 'QuotaExceededError' });
    db.edit([set(C('x', 'season'), 5)]);
    expect(await db.flush()).toBe(false);
    expect(db.status().blocked).toBe(true);
    db.edit([set(C('x', 'notes'), 'still here')]);
    await db.flush();
    stop();
    expect(db.status()).toEqual({ pending: 0, blocked: false, outdated: false });
    // One run per status publish, with the very object the engine published, in order.
    expect(seen).toHaveLength(published.length + 1);
    expect(seen.slice(1).every((s, i) => s === published[i])).toBe(true);
    expect(published.length).toBeGreaterThan(2);
    dispose();
  });

  it('an effect that edits when the view changes sees every snapshot in order', async () => {
    const db = await openTab({ settle: false });
    await db.command('$create', { record: ctxRecord('x') }, ['ctx:x']);
    const seasons: (number | undefined)[] = [];
    const dispose = createRoot((dispose) => {
      createEffect(
        () => db.state.ctx.x?.config.season,
        (season) => {
          seasons.push(season);
          // A derived value kept in step from the view (what the host's effects do).
          if (season !== undefined && season % 2 === 1) db.edit([set(C('x', 'season'), season + 1)]);
        },
      );
      return dispose;
    });
    flush();
    db.edit([set(C('x', 'season'), 1)]);
    flush();
    expect(seasons).toEqual([undefined, 1, 2]);
    expect(db.state.ctx.x.config.season).toBe(2);
    expect(canon(db.state)).toBe(canon(db.engine.view.get()));
    dispose();
  });

  it("an edit made while a scope runs is taken in: the store is the adapter's own state", async () => {
    const db = await openTab({ settle: false });
    await db.command('$create', { record: ctxRecord('x') }, ['ctx:x']);
    const dispose = createRoot((dispose) => {
      db.edit([set(C('x', 'season'), 7)]); // a component's setup, say: an owned scope
      return dispose;
    });
    flush();
    expect(db.state.ctx.x.config.season).toBe(7);
    dispose();
  });

  it("shows a publish at Solid's next flush, and several publishes as one run", async () => {
    const db = await openTab({ settle: false });
    await db.command('$create', { record: ctxRecord('x') }, ['ctx:x']);
    const seasons: (number | undefined)[] = [];
    const dispose = createRoot((dispose) => {
      createEffect(
        () => db.state.ctx.x?.config.season,
        (season) => void seasons.push(season),
      );
      return dispose;
    });
    flush();
    db.edit([set(C('x', 'season'), 1)]);
    expect(db.state.ctx.x.config.season).toBeUndefined(); // the store, before the flush…
    expect(db.engine.view.get().ctx.x.config.season).toBe(1); // …and the engine, which has it at once
    db.edit([set(C('x', 'season'), 2)]);
    db.edit([set(C('x', 'season'), 3)]);
    await Promise.resolve(); // Solid's own flush, a microtask after the first write
    expect(db.state.ctx.x.config.season).toBe(3);
    expect(seasons).toEqual([undefined, 3]);
    dispose();
  });

  it('close() stops following the engine and closes it', async () => {
    const db = await openTab();
    let live = 0;
    const counting = <T>(r: { get(): T; subscribe(fn: (v: T) => void): () => void }) => ({
      get: r.get,
      subscribe(fn: (v: T) => void) {
        live++;
        const stop = r.subscribe(fn);
        return () => {
          live--;
          stop();
        };
      },
    });
    const engine = db.engine;
    const close = vi.spyOn(engine, 'close');
    const store = createHostDbStore({ ...engine, view: counting(engine.view), status: counting(engine.status), close: engine.close });
    expect(live).toBe(2);
    store.close();
    expect(live).toBe(0);
    expect(close).toHaveBeenCalledTimes(1);
  });
});

describe('createHostDbStore over any sequence of snapshots', () => {
  /** An engine stand-in whose view and status the test publishes itself. */
  function fakeEngine(initial: Root) {
    deepFreeze(initial);
    const view = createReadable(initial);
    const status = createReadable<DbStatus>({ pending: 0, blocked: false, outdated: false });
    const engine: HostDb<Ctx, Glob> = {
      view,
      status,
      ready: Promise.resolve(),
      edit: () => {},
      command: () => Promise.resolve(undefined as never),
      flush: () => Promise.resolve(true),
      checkFreshness: () => Promise.resolve(),
      readCommitted: () => Promise.resolve(new Map()),
      close: () => {},
    };
    const publish = (next: Root) => {
      deepFreeze(next);
      view.set(next);
    };
    return { engine, publish };
  }

  // A seeded, copy-on-write random walk over plain-data trees: values, objects with and without
  // ids, arrays of values, arrays of arrays and arrays of id'd objects, keys deleted or set to
  // undefined, ids changed, elements inserted, removed and moved, and nodes that change kind.
  function rng(seed: number) {
    let s = seed;
    const m = 2 ** 31 - 1; // the Lehmer generator db.test.ts uses
    return () => {
      s = (s * 16807) % m;
      return s / m;
    };
  }
  function randomTree(r: () => number, depth: number): unknown {
    const k = r();
    if (depth <= 0 || k < 0.3) return [1, 'two', true, null, 0, -1.5][Math.floor(r() * 6)];
    if (k < 0.5) return Array.from({ length: Math.floor(r() * 4) }, () => randomTree(r, depth - 1));
    if (k < 0.7) return Array.from({ length: Math.floor(r() * 4) }, (_, i) => ({ id: `e${Math.floor(r() * 6)}${i}`, v: randomTree(r, depth - 1) }));
    const o: Record<string, unknown> = {};
    for (let i = Math.floor(r() * 4); i > 0; i--) o[`k${Math.floor(r() * 5)}`] = randomTree(r, depth - 1);
    if (r() < 0.4) o.id = `o${Math.floor(r() * 3)}`;
    return o;
  }
  /** A copy of `node` with one random change somewhere below it (or `node` itself replaced). */
  function mutate(r: () => number, node: unknown, depth: number): unknown {
    const isObj = node !== null && typeof node === 'object';
    if (!isObj || depth > 4 || r() < 0.2) {
      const k = r();
      if (k < 0.5) return randomTree(r, 2);
      return isObj && !Array.isArray(node) ? Object.values(node as object) : { id: 'o1', was: node }; // kind change
    }
    if (Array.isArray(node)) {
      const a = node.slice();
      const k = r();
      if (a.length && k < 0.5) {
        const i = Math.floor(r() * a.length);
        a[i] = mutate(r, a[i], depth + 1);
      } else if (k < 0.7) a.splice(Math.floor(r() * (a.length + 1)), 0, randomTree(r, 1));
      else if (a.length && k < 0.85) a.splice(Math.floor(r() * a.length), 1);
      else if (a.length > 1) a.push(...a.splice(0, 1)); // a move
      return a;
    }
    const o = { ...(node as Record<string, unknown>) };
    const keys = Object.keys(o);
    const k = r();
    if (keys.length && k < 0.55) {
      const key = keys[Math.floor(r() * keys.length)];
      o[key] = mutate(r, o[key], depth + 1);
    } else if (keys.length && k < 0.7) delete o[keys[Math.floor(r() * keys.length)]];
    else if (keys.length && k < 0.8) o[keys[Math.floor(r() * keys.length)]] = undefined;
    else if (k < 0.9) o.id = `o${Math.floor(r() * 3)}`;
    else o[`k${Math.floor(r() * 7)}`] = randomTree(r, 2);
    return o;
  }

  it.each([1, 2, 3, 4, 5, 6, 699, 1247])('ends every publish equal to the snapshot (seed %i)', (seed) => {
    const r = rng(seed * 7919);
    let root = {
      ctx: { a: { id: 'a', tree: randomTree(r, 4) }, b: { id: 'b', tree: randomTree(r, 4) } },
      global: { rev: 0 },
      index: { order: ['a', 'b'] },
    } as unknown as Root;
    const { engine, publish } = fakeEngine(root);
    const store = createHostDbStore(engine);
    let runs = 0;
    const dispose = createRoot((dispose) => {
      watch(() => {
        canon(store.state);
        runs++;
      });
      return dispose;
    });
    flush();
    for (let step = 0; step < 150; step++) {
      const before = runs;
      const ctx = root.ctx as Record<string, { id: string; tree: unknown }>;
      const id = r() < 0.5 ? 'a' : 'b';
      root =
        r() < 0.1
          ? ({ ...root, index: { order: r() < 0.5 ? ['a', 'b'] : ['b', 'a'] } } as unknown as Root)
          : { ...root, ctx: { ...ctx, [id]: { ...ctx[id], tree: mutate(r, ctx[id].tree, 0) } } };
      const prevCanon = canon(snapshot(store.state));
      publish(root);
      flush();
      expect(canon(snapshot(store.state))).toBe(canon(root));
      // One write per publish: at most one run, and one whenever the view changed. (Deleting a
      // key that held undefined changes no canonical view but is a change of keys, as it is
      // for Solid's reconcile, so a run then is allowed.)
      expect(runs - before).toBeLessThanOrEqual(1);
      if (canon(root) !== prevCanon) expect(runs - before).toBe(1);
    }
    // And a context that comes and goes.
    publish({ ...root, ctx: { a: (root.ctx as Record<string, unknown>).a } } as Root);
    flush();
    expect('b' in store.state.ctx).toBe(false);
    publish({ ...root });
    flush();
    expect(canon(snapshot(store.state))).toBe(canon(root));
    dispose();
  });
});
