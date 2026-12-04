// The engine's reactivity contract: what `view` and `status` promise to whoever follows them.
// A framework adapter (@tpg-kit/solid) builds on exactly this:
//   - one publish per applied batch (boot, an edit, a re-read, a save's aftermath);
//   - a record nobody changed keeps its object identity, so the adapter can update finely;
//   - a published snapshot never changes;
//   - a change that doesn't apply publishes nothing;
//   - status changes inside a batch reach subscribers as one publish.
import { afterEach, describe, expect, it } from 'vitest';
import { createMemoryShared, type MemoryShared, memoryBackend } from './backend';
import { type CtxRecordBase, createHostDb, type DbRoot, type DbStatus, type GlobalRecordBase, type HostDb, type Notice } from './db';
import { insert, set } from './ops';

interface Ctx extends CtxRecordBase {
  config: { name: string; season?: number; notes?: string; teams: { id: string; name?: string }[]; teamCount?: number };
}
interface Glob extends GlobalRecordBase {
  players: { id: string; nickname: string }[];
}
type Root = DbRoot<Ctx, Glob>;

const open: HostDb<Ctx, Glob>[] = [];
afterEach(() => {
  for (const db of open.splice(0)) db.close();
});

function deepFreeze<T>(v: T): T {
  if (v && typeof v === 'object' && !Object.isFrozen(v)) {
    Object.freeze(v);
    for (const k of Object.keys(v)) deepFreeze((v as Record<string, unknown>)[k]);
  }
  return v;
}

/** A tab whose every published snapshot is deep-frozen: any later write into one would throw. */
function tab(shared: MemoryShared, name: string, notices: Notice[] = []) {
  const views: Root[] = [];
  const statuses: DbStatus[] = [];
  const db = createHostDb<Ctx, Glob>({
    backend: memoryBackend(shared),
    defaultGlobal: () => ({ schema: 1, rev: 0, players: [] }),
    // Keeps a derived field in step, as the host's finalize does.
    finalize: (rec) => {
      if (rec.config.teamCount !== rec.config.teams.length) rec.config.teamCount = rec.config.teams.length;
    },
    onNotice: (n) => notices.push(n),
    tabId: name,
  });
  db.view.subscribe((v) => views.push(deepFreeze(v)));
  db.status.subscribe((s) => statuses.push(s));
  open.push(db);
  return { db, views, statuses, notices };
}

const record = (id: string): Ctx => ({ id, schema: 1, epoch: 0, rev: 0, config: { name: id.toUpperCase(), teams: [] } });
const C = (id: string, ...p: (string | { id: string })[]) => ['ctx', id, 'config', ...p];

async function twoContexts(shared: MemoryShared, name = 'A') {
  const t = tab(shared, name);
  await t.db.ready;
  await t.db.command('$create', { record: record('x') }, ['ctx:x']);
  await t.db.command('$create', { record: record('y') }, ['ctx:y']);
  return t;
}

describe('the view: one publish per applied batch', () => {
  it('boot publishes once, and subscribe never calls back straight away', async () => {
    const shared = createMemoryShared();
    await twoContexts(shared);
    const b = tab(shared, 'B');
    expect(b.views).toHaveLength(0);
    await b.db.ready;
    expect(b.views).toHaveLength(1);
    expect(Object.keys(b.views[0].ctx).sort()).toEqual(['x', 'y']);
  });

  it('an edit of several ops (plus finalize) publishes once, at once', async () => {
    const { db, views } = await twoContexts(createMemoryShared());
    const before = views.length;
    db.edit([set(C('x', 'season'), 1), set(C('x', 'notes'), 'n'), insert(C('x', 'teams'), { id: 't1' })]);
    expect(views).toHaveLength(before + 1);
    expect(db.view.get()).toBe(views[views.length - 1]);
    expect(db.view.get().ctx.x.config).toMatchObject({ season: 1, notes: 'n', teamCount: 1 });
  });

  it("a subscriber's own edit is delivered after it returns, in order, never re-entrantly", async () => {
    const { db } = await twoContexts(createMemoryShared());
    const seen: (number | undefined)[] = [];
    let inside = 0;
    let maxInside = 0;
    db.view.subscribe((v) => {
      inside++;
      maxInside = Math.max(maxInside, inside);
      seen.push(v.ctx.x.config.season);
      if (v.ctx.x.config.season === 1) {
        db.edit([set(C('x', 'season'), 2)]);
        expect(db.view.get().ctx.x.config.season).toBe(2); // get() is already the newest
      }
      inside--;
    });
    db.edit([set(C('x', 'season'), 1)]);
    expect(seen).toEqual([1, 2]);
    expect(maxInside).toBe(1);
  });
});

describe('the view: identity and immutability', () => {
  it('a record nobody changed keeps its identity, through edits, saves and re-reads', async () => {
    const shared = createMemoryShared();
    const a = await twoContexts(shared, 'A');
    const b = tab(shared, 'B');
    await b.db.ready;
    const y = a.db.view.get().ctx.y;
    a.db.edit([set(C('x', 'season'), 1)]);
    expect(a.db.view.get().ctx.y).toBe(y);
    const x = a.db.view.get().ctx.x;
    await a.db.flush(); // the save's aftermath: the view already holds the record, only the index moves
    expect(a.db.view.get().ctx.x).toBe(x);
    expect(a.db.view.get().index.rev).toBeGreaterThan(a.views[a.views.length - 2].index.rev);
    const by = b.db.view.get().ctx.y;
    await b.db.checkFreshness(); // B re-reads x (A saved it) and leaves y alone
    expect(b.db.view.get().ctx.x.config.season).toBe(1);
    expect(b.db.view.get().ctx.y).toBe(by);
  });

  it('a published snapshot never changes while edits, commands, saves and re-reads go on', async () => {
    const shared = createMemoryShared();
    const a = await twoContexts(shared, 'A');
    const b = tab(shared, 'B');
    await b.db.ready;
    const taken = { a: a.views.map((v) => JSON.stringify(v)), b: b.views.map((v) => JSON.stringify(v)) };
    for (let i = 0; i < 20; i++) {
      const t = i % 2 ? a : b;
      t.db.edit([insert(C('x', 'teams'), { id: `t${i}`, name: t === a ? 'A' : 'B' }), set(C('y', 'season'), i)]);
      if (i % 5 === 0) await t.db.flush();
      if (i % 7 === 0) await (t === a ? b : a).db.checkFreshness();
    }
    await a.db.command('$replace', { record: record('y') }, ['ctx:y']);
    await a.db.command('$delete', { id: 'x' }, ['ctx:x']);
    await Promise.all([a.db.flush(), b.db.flush()]);
    await b.db.checkFreshness();
    // Every snapshot was deep-frozen when published, so a write into one would have thrown; and
    // the first ones still read as they did.
    expect(a.views.slice(0, taken.a.length).map((v) => JSON.stringify(v))).toEqual(taken.a);
    expect(b.views.slice(0, taken.b.length).map((v) => JSON.stringify(v))).toEqual(taken.b);
    expect(a.views.length + b.views.length).toBeGreaterThan(taken.a.length + taken.b.length + 20);
    expect(b.db.view.get().ctx.x).toBeUndefined();
  });
});

describe('the view: nothing applied, nothing published', () => {
  it('a selector miss, a gone context, an empty list or a value that is not plain data publish nothing', async () => {
    const notices: Notice[] = [];
    const shared = createMemoryShared();
    const t = tab(shared, 'A', notices);
    await t.db.ready;
    await t.db.command('$create', { record: record('x') }, ['ctx:x']);
    const before = t.views.length;
    const view = t.db.view.get();
    t.db.edit([set(C('x', 'teams', { id: 'nope' }, 'name'), 'z')]);
    t.db.edit([set(C('ghost', 'season'), 1)]);
    t.db.edit([]);
    t.db.edit([set(C('x', 'fn'), () => 1)]);
    expect(t.views).toHaveLength(before);
    expect(t.db.view.get()).toBe(view);
    expect(notices.map((n) => n.kind)).toEqual(['dropped', 'error']);
  });

  it('a partial miss keeps the parents it created on the way', async () => {
    const t = tab(createMemoryShared(), 'A');
    await t.db.ready;
    await t.db.command('$create', { record: record('x') }, ['ctx:x']);
    const before = t.views.length;
    t.db.edit([set(C('x', 'deep', 'a', { id: 'z' }, 'b'), 1)]);
    expect(t.views).toHaveLength(before + 1);
    expect(t.db.view.get().ctx.x.config).toMatchObject({ deep: { a: {} } });
  });

  it('a notice fired inside an edit sees the snapshot from before that edit', async () => {
    let seen: number | undefined | 'none' = 'none';
    let db: HostDb<Ctx, Glob> | undefined;
    db = createHostDb<Ctx, Glob>({
      backend: memoryBackend(createMemoryShared()),
      defaultGlobal: () => ({ schema: 1, rev: 0, players: [] }),
      onNotice: () => {
        seen = db?.view.get().ctx.x?.config.season;
      },
    });
    open.push(db);
    await db.ready;
    await db.command('$create', { record: record('x') }, ['ctx:x']);
    db.edit([set(C('x', 'season'), 5), set(C('ghost', 'season'), 1)]);
    expect(seen).toBeUndefined(); // the edit's own write wasn't published yet
    expect(db.view.get().ctx.x.config.season).toBe(5);
  });
});

describe('status', () => {
  it('status changes inside one batch reach subscribers as one publish', async () => {
    const shared = createMemoryShared();
    const a = await twoContexts(shared, 'A');
    const b = tab(shared, 'B');
    await b.db.ready;
    // B's edits to x and y can't be saved yet: the disk is full, so they stay queued.
    shared.failNext = Object.assign(new Error('full'), { name: 'QuotaExceededError' });
    b.db.edit([set(C('x', 'season'), 1)]);
    b.db.edit([set(C('y', 'season'), 1)]);
    // (No flush: a flush would try again, and the retry would go through. The next retry is 2 s
    // away, so they stay queued.)
    while (!b.db.status.get().blocked) await new Promise((r) => setTimeout(r, 1));
    expect(b.db.status.get()).toEqual({ pending: 2, blocked: true, outdated: false });
    // A deletes both. B's catch-up drops both queued edits in ONE re-read batch.
    await a.db.command('$delete', { id: 'x' }, ['ctx:x']);
    await a.db.command('$delete', { id: 'y' }, ['ctx:y']);
    const statuses = b.statuses.length;
    const views = b.views.length;
    await b.db.checkFreshness();
    expect(b.statuses.length - statuses).toBe(1);
    expect(b.statuses[b.statuses.length - 1]).toEqual({ pending: 0, blocked: true, outdated: false });
    expect(b.views.length - views).toBe(1);
    expect(b.notices.filter((n) => n.kind === 'dropped')).toHaveLength(2);
  });

  it('outside a batch, every status change publishes (a new object each time)', async () => {
    const t = tab(createMemoryShared(), 'A');
    await t.db.ready;
    const before = t.statuses.length;
    await t.db.command('$create', { record: record('x') }, ['ctx:x']);
    // queued (pending 1), taken into a save (pending 1), saved (pending 0)
    expect(t.statuses.slice(before)).toEqual([
      { pending: 1, blocked: false, outdated: false },
      { pending: 1, blocked: false, outdated: false },
      { pending: 0, blocked: false, outdated: false },
    ]);
  });
});
