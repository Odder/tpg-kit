import { describe, it, expect, afterEach } from 'vitest';
import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { createHostDb, Conflict, type CtxRecordBase, type GlobalRecordBase, type HostDb, type Notice } from './solid-double.test-utils';
import { memoryBackend, createMemoryShared, openIdbBackend, type Backend, type MemoryShared } from './backend';
import { set, insert, remove, upsert } from './ops';

interface Team {
  id: string;
  name?: string;
}
interface Ctx extends CtxRecordBase {
  config: { name: string; season?: number; notes?: string; counter?: number; teams: Team[] };
}
interface Glob extends GlobalRecordBase {
  players: { id: string; nickname: string }[];
}

type Tab = HostDb<Ctx, Glob> & { notices: Notice[]; hidden: boolean; name: string };

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
let channelSeq = 0;
let channelName = '';
const open: Tab[] = [];

afterEach(() => {
  for (const t of open.splice(0)) t.close();
  channelName = `host-db-test-${++channelSeq}`;
});
channelName = `host-db-test-${++channelSeq}`;

async function openTab(backend: Backend, name: string): Promise<Tab> {
  const notices: Notice[] = [];
  const holder = { hidden: false };
  const db = createHostDb<Ctx, Glob>({
    backend,
    channel: new BroadcastChannel(channelName) as unknown as BroadcastChannel,
    defaultGlobal: () => ({ schema: 1, rev: 0, players: [] }),
    isHidden: () => holder.hidden,
    onNotice: (n) => notices.push(n),
    tabId: name,
    commands: {
      bump(cx, args: { id: string }) {
        const rec = cx.root.ctx[args.id];
        if (!rec) throw new Conflict('gone');
        rec.config.counter = (rec.config.counter ?? 0) + 1;
        return rec.config.counter;
      },
      lockIf(cx, args: { id: string; expectSeason: number }) {
        const rec = cx.root.ctx[args.id];
        if (rec.config.season !== args.expectSeason) throw new Conflict('season changed');
        rec.config.notes = 'locked';
      },
    },
  });
  await db.ready;
  const tab = Object.assign(db, { notices, name }) as Tab;
  Object.defineProperty(tab, 'hidden', {
    get: () => holder.hidden,
    set: (v: boolean) => {
      holder.hidden = v;
    },
  });
  open.push(tab);
  return tab;
}

const ctxRecord = (id: string, name: string): Ctx => ({
  id,
  schema: 1,
  epoch: 0,
  rev: 0,
  config: { name, teams: [] },
});

/** Let every tab save, deliver broadcasts, and catch up. */
async function settle(...tabs: Tab[]): Promise<void> {
  for (let i = 0; i < 4; i++) {
    await Promise.all(tabs.map((t) => t.flush()));
    await sleep(15);
  }
}

const C = (id: string, ...p: (string | { id: string })[]) => ['ctx', id, 'config', ...p];

function stored(shared: MemoryShared, key: string): any {
  return shared.data.get(key);
}

describe('host db — one tab', () => {
  it('applies an edit to the view at once and saves it', async () => {
    const shared = createMemoryShared();
    const a = await openTab(memoryBackend(shared), 'A');
    await a.command('$create', { record: ctxRecord('x', 'X') }, ['ctx:x']);
    a.edit([set(C('x', 'season'), 3)]);
    expect(a.state.ctx.x.config.season).toBe(3); // synchronous
    await a.flush();
    expect(stored(shared, 'ctx:x').config.season).toBe(3);
    expect(stored(shared, 'ctx:x').rev).toBe(2);
    expect(stored(shared, 'index').order).toEqual(['x']);
    // A reload reads it back.
    const again = await openTab(memoryBackend(shared), 'A2');
    expect(again.state.ctx.x.config.season).toBe(3);
  });

  it('coalesces a burst of edits into one save', async () => {
    const shared = createMemoryShared();
    const a = await openTab(memoryBackend(shared), 'A');
    await a.command('$create', { record: ctxRecord('x', 'X') }, ['ctx:x']);
    const before = stored(shared, 'ctx:x').rev;
    for (let i = 0; i < 20; i++) a.edit([set(C('x', 'notes'), 'n'.repeat(i))]);
    await a.flush();
    expect(stored(shared, 'ctx:x').rev).toBe(before + 1);
    expect(stored(shared, 'ctx:x').config.notes).toBe('n'.repeat(19));
  });
});

describe('host db — two tabs, different contexts', () => {
  it('each tab only ever writes its own context, and sees the other one live', async () => {
    const shared = createMemoryShared();
    const a = await openTab(memoryBackend(shared), 'A');
    const b = await openTab(memoryBackend(shared), 'B');
    await a.command('$create', { record: ctxRecord('x', 'X') }, ['ctx:x']);
    await b.command('$create', { record: ctxRecord('y', 'Y') }, ['ctx:y']);
    await settle(a, b);
    a.edit([set(C('x', 'season'), 1)]);
    b.edit([set(C('y', 'season'), 2)]);
    a.edit([set(C('x', 'notes'), 'from A')]);
    await settle(a, b);
    expect(stored(shared, 'ctx:x').config).toMatchObject({ season: 1, notes: 'from A' });
    expect(stored(shared, 'ctx:y').config).toMatchObject({ season: 2 });
    expect(stored(shared, 'ctx:y').config.notes).toBeUndefined();
    expect(b.state.ctx.x.config.notes).toBe('from A');
    expect(a.state.ctx.y.config.season).toBe(2);
  });
});

describe('host db — two tabs, same context', () => {
  it('concurrent edits to different fields both survive', async () => {
    const shared = createMemoryShared();
    const a = await openTab(memoryBackend(shared), 'A');
    const b = await openTab(memoryBackend(shared), 'B');
    await a.command('$create', { record: ctxRecord('x', 'X') }, ['ctx:x']);
    await settle(a, b);
    // Both edit before either has seen the other's save.
    a.edit([set(C('x', 'season'), 7)]);
    b.edit([set(C('x', 'notes'), 'B wrote this')]);
    await settle(a, b);
    expect(stored(shared, 'ctx:x').config).toMatchObject({ season: 7, notes: 'B wrote this' });
    expect(a.state.ctx.x.config).toMatchObject({ season: 7, notes: 'B wrote this' });
    expect(b.state.ctx.x.config).toMatchObject({ season: 7, notes: 'B wrote this' });
  });

  it('a tab that missed every update still never overwrites newer data', async () => {
    const shared = createMemoryShared();
    const a = await openTab(memoryBackend(shared), 'A');
    const b = await openTab(memoryBackend(shared), 'B');
    await a.command('$create', { record: ctxRecord('x', 'X') }, ['ctx:x']);
    await settle(a, b);
    a.hidden = true; // A stops catching up
    b.edit([set(C('x', 'season'), 4), insert(C('x', 'teams'), { id: 't1', name: 'B team' })]);
    await settle(b);
    await sleep(20);
    expect(a.state.ctx.x.config.season).toBeUndefined(); // A's view is stale…
    a.edit([set(C('x', 'notes'), 'A, from a stale view')]);
    await a.flush();
    // …but its save landed on the newest record: B's edits are intact.
    expect(stored(shared, 'ctx:x').config).toMatchObject({ season: 4, notes: 'A, from a stale view' });
    expect(stored(shared, 'ctx:x').config.teams).toEqual([{ id: 't1', name: 'B team' }]);
    // And A's view caught up with the record its save produced.
    expect(a.state.ctx.x.config.season).toBe(4);
  });

  it('concurrent inserts into one list both land', async () => {
    const shared = createMemoryShared();
    const a = await openTab(memoryBackend(shared), 'A');
    const b = await openTab(memoryBackend(shared), 'B');
    await a.command('$create', { record: ctxRecord('x', 'X') }, ['ctx:x']);
    await settle(a, b);
    a.edit([insert(C('x', 'teams'), { id: 'ta' })]);
    b.edit([insert(C('x', 'teams'), { id: 'tb' })]);
    await settle(a, b);
    expect(
      stored(shared, 'ctx:x')
        .config.teams.map((t: Team) => t.id)
        .sort(),
    ).toEqual(['ta', 'tb']);
    expect(a.state.ctx.x.config.teams.map((t) => t.id).sort()).toEqual(['ta', 'tb']);
    expect(b.state.ctx.x.config.teams.map((t) => t.id).sort()).toEqual(['ta', 'tb']);
  });

  it('a hidden tab catches up when it is shown', async () => {
    const shared = createMemoryShared();
    const a = await openTab(memoryBackend(shared), 'A');
    const b = await openTab(memoryBackend(shared), 'B');
    await a.command('$create', { record: ctxRecord('x', 'X') }, ['ctx:x']);
    await settle(a, b);
    b.hidden = true;
    a.edit([set(C('x', 'season'), 9)]);
    await settle(a);
    await sleep(20);
    expect(b.state.ctx.x.config.season).toBeUndefined();
    b.hidden = false;
    await b.checkFreshness();
    expect(b.state.ctx.x.config.season).toBe(9);
  });
});

describe('host db — deletes, restores and decisions', () => {
  it('drops (and reports) edits to a context deleted in another tab', async () => {
    const shared = createMemoryShared();
    const a = await openTab(memoryBackend(shared), 'A');
    const b = await openTab(memoryBackend(shared), 'B');
    await a.command('$create', { record: ctxRecord('x', 'X') }, ['ctx:x']);
    await settle(a, b);
    b.hidden = true;
    await a.command('$delete', { id: 'x' }, ['ctx:x']);
    b.edit([set(C('x', 'season'), 1)]);
    await settle(a, b);
    expect(shared.data.has('ctx:x')).toBe(false); // never resurrected
    expect(b.notices.some((n) => n.kind === 'dropped')).toBe(true);
    expect(b.state.ctx.x).toBeUndefined();
  });

  it('a restore starts a new epoch: unsaved edits to the old copy are dropped, not replayed', async () => {
    const shared = createMemoryShared();
    const a = await openTab(memoryBackend(shared), 'A');
    const b = await openTab(memoryBackend(shared), 'B');
    await a.command('$create', { record: ctxRecord('x', 'X') }, ['ctx:x']);
    await settle(a, b);
    b.hidden = true;
    await a.command('$replace', { record: { ...ctxRecord('x', 'X restored'), config: { name: 'X restored', teams: [], season: 2 } } }, ['ctx:x']);
    b.edit([set(C('x', 'season'), 99)]);
    await settle(a, b);
    expect(stored(shared, 'ctx:x').config).toMatchObject({ name: 'X restored', season: 2 });
    expect(b.notices.some((n) => n.kind === 'dropped')).toBe(true);
    b.hidden = false;
    await b.checkFreshness();
    expect(b.state.ctx.x.config.season).toBe(2);
  });

  it('commands run once on the newest record, never on a stale view', async () => {
    const shared = createMemoryShared();
    const a = await openTab(memoryBackend(shared), 'A');
    const b = await openTab(memoryBackend(shared), 'B');
    await a.command('$create', { record: ctxRecord('x', 'X') }, ['ctx:x']);
    await settle(a, b);
    const results = await Promise.all([
      ...Array.from({ length: 10 }, () => a.command<number>('bump', { id: 'x' }, ['ctx:x'])),
      ...Array.from({ length: 10 }, () => b.command<number>('bump', { id: 'x' }, ['ctx:x'])),
    ]);
    await settle(a, b);
    expect(stored(shared, 'ctx:x').config.counter).toBe(20);
    expect(new Set(results).size).toBe(20);
    expect(a.state.ctx.x.config.counter).toBe(20);
  });

  it('a decision whose precondition changed is refused and writes nothing', async () => {
    const shared = createMemoryShared();
    const a = await openTab(memoryBackend(shared), 'A');
    const b = await openTab(memoryBackend(shared), 'B');
    await a.command('$create', { record: ctxRecord('x', 'X') }, ['ctx:x']);
    a.edit([set(C('x', 'season'), 1)]);
    await settle(a, b);
    b.edit([set(C('x', 'season'), 2)]); // B changes it first
    await b.flush();
    await expect(a.command('lockIf', { id: 'x', expectSeason: 1 }, ['ctx:x'])).rejects.toBeInstanceOf(Conflict);
    expect(stored(shared, 'ctx:x').config.notes).toBeUndefined();
  });
});

describe('host db — storage trouble', () => {
  it('a full disk keeps every edit and retries until it saves', async () => {
    const shared = createMemoryShared();
    const a = await openTab(memoryBackend(shared), 'A');
    await a.command('$create', { record: ctxRecord('x', 'X') }, ['ctx:x']);
    shared.failNext = Object.assign(new Error('full'), { name: 'QuotaExceededError' });
    a.edit([set(C('x', 'season'), 5)]);
    expect(await a.flush()).toBe(false);
    expect(a.status().blocked).toBe(true);
    expect(stored(shared, 'ctx:x').config.season).toBeUndefined();
    a.edit([set(C('x', 'notes'), 'still here')]);
    await a.flush();
    expect(a.status().blocked).toBe(false);
    expect(stored(shared, 'ctx:x').config).toMatchObject({ season: 5, notes: 'still here' });
  });

  it('an edit that can never be saved is dropped with a notice and the view reverts', async () => {
    const shared = createMemoryShared();
    const a = await openTab(memoryBackend(shared), 'A');
    await a.command('$create', { record: ctxRecord('x', 'X') }, ['ctx:x']);
    shared.failNext = new Error('boom');
    a.edit([set(C('x', 'season'), 5)]);
    await a.flush();
    expect(a.notices.some((n) => n.kind === 'error')).toBe(true);
    expect(a.state.ctx.x.config.season).toBeUndefined();
  });

  it('a record written by a newer build makes the tab read-only', async () => {
    const shared = createMemoryShared();
    const a = await openTab(memoryBackend(shared), 'A');
    await a.command('$create', { record: ctxRecord('x', 'X') }, ['ctx:x']);
    // What a newer build's first save leaves behind: a newer schema on the record and the index.
    shared.data.set('ctx:x', { ...stored(shared, 'ctx:x'), schema: 99, rev: 50 });
    shared.data.set('index', { ...stored(shared, 'index'), schema: 99, rev: 50, ctx: { x: { epoch: 1, rev: 50 } } });
    await a.checkFreshness();
    expect(a.status().outdated).toBe(true);
    a.edit([set(C('x', 'season'), 1)]);
    await a.flush();
    expect(stored(shared, 'ctx:x').config.season).toBeUndefined();
  });
});

describe('host db — random interleavings vs a serial reference', () => {
  it.each([1234, 99, 4242, 7])('every edit lands once, no team lost or revived (seed %i)', async (seedStart) => {
    const shared = createMemoryShared();
    const a = await openTab(memoryBackend(shared), 'A');
    const b = await openTab(memoryBackend(shared), 'B');
    await a.command('$create', { record: ctxRecord('x', 'X') }, ['ctx:x']);
    await settle(a, b);

    let seed = seedStart;
    const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const alive = new Set<string>();
    const removed = new Set<string>();
    let n = 0;
    // A tab can only remove or rename what it can see — like a host can.
    const visible = (tab: Tab) => tab.state.ctx.x.config.teams.map((t) => t.id).filter((id) => alive.has(id));
    for (let step = 0; step < 200; step++) {
      const tab = rnd() < 0.5 ? a : b;
      const r = rnd();
      const seen = visible(tab);
      if (r < 0.4) {
        const id = `t${n++}`;
        alive.add(id);
        tab.edit([insert(C('x', 'teams'), { id, name: tab.name })]);
      } else if (r < 0.6 && seen.length) {
        const id = seen[Math.floor(rnd() * seen.length)];
        alive.delete(id);
        removed.add(id);
        tab.edit([remove(C('x', 'teams', { id }))]);
      } else if (r < 0.8 && seen.length) {
        const id = seen[Math.floor(rnd() * seen.length)];
        tab.edit([set(C('x', 'teams', { id }, 'name'), `${tab.name}${step}`)]);
      } else {
        tab.edit([upsert(['global', 'players'], { id: `p${step % 7}` }, { id: `p${step % 7}`, nickname: `${tab.name}${step}` })]);
      }
      if (rnd() < 0.3) await sleep(rnd() * 6);
    }
    await settle(a, b);
    const teams: Team[] = stored(shared, 'ctx:x').config.teams;
    const ids = teams.map((t) => t.id);
    // No team lost, none duplicated, every removal honoured.
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids.sort()).toEqual([...alive].sort());
    for (const id of removed) expect(ids).not.toContain(id);
    // Both views converge on exactly what's stored.
    expect(JSON.parse(JSON.stringify(a.state.ctx.x.config))).toEqual(stored(shared, 'ctx:x').config);
    expect(JSON.parse(JSON.stringify(b.state.ctx.x.config))).toEqual(stored(shared, 'ctx:x').config);
    expect(JSON.parse(JSON.stringify(a.state.global.players))).toEqual(stored(shared, 'global').players);
  });
});

describe('host db — real IndexedDB (fake-indexeddb), two connections', () => {
  it('serializes read-modify-write transactions across connections', async () => {
    const factory = new IDBFactory();
    const ba = await openIdbBackend(factory);
    const bb = await openIdbBackend(factory);
    expect(ba && bb).toBeTruthy();
    const a = await openTab(ba!, 'A');
    const b = await openTab(bb!, 'B');
    await a.command('$create', { record: ctxRecord('x', 'X') }, ['ctx:x']);
    await settle(a, b);
    await Promise.all([
      ...Array.from({ length: 25 }, () => a.command('bump', { id: 'x' }, ['ctx:x'])),
      ...Array.from({ length: 25 }, () => b.command('bump', { id: 'x' }, ['ctx:x'])),
    ]);
    const rec = (await a.readCommitted(['ctx:x'])).get('ctx:x') as Ctx;
    expect(rec.config.counter).toBe(50);
  });

  it('edits from two connections to one context both survive', async () => {
    const factory = new IDBFactory();
    const a = await openTab((await openIdbBackend(factory))!, 'A');
    const b = await openTab((await openIdbBackend(factory))!, 'B');
    await a.command('$create', { record: ctxRecord('x', 'X') }, ['ctx:x']);
    await settle(a, b);
    a.edit([set(C('x', 'season'), 3)]);
    b.edit([set(C('x', 'notes'), 'b')]);
    a.edit([insert(C('x', 'teams'), { id: 't1' })]);
    b.edit([insert(C('x', 'teams'), { id: 't2' })]);
    await settle(a, b);
    const rec = (await a.readCommitted(['ctx:x'])).get('ctx:x') as Ctx;
    expect(rec.config).toMatchObject({ season: 3, notes: 'b' });
    expect(rec.config.teams.map((t) => t.id).sort()).toEqual(['t1', 't2']);
    expect(b.state.ctx.x.config.teams.map((t) => t.id).sort()).toEqual(['t1', 't2']);
  });
});
