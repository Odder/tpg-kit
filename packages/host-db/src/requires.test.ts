// An edit's `requires` (D63): the paths an edit depends on as a whole. While they're there,
// the edit is an ordinary one; when another tab has taken one away (a round it locked), the whole
// edit is dropped with the notice, a removal and the writes beside it included, never half of it.
// A requirement lies in a record the edit writes (a save reads only those): one elsewhere is refused.
import { afterEach, describe, expect, it } from 'vitest';
import { createMemoryShared, memoryBackend, type MemoryShared } from './backend';
import { type CtxRecordBase, createHostDb, type GlobalRecordBase, type HostDb, type Notice } from './db';
import { patch, remove, set, unset, type Seg } from './ops';

interface Round {
  id: string;
  status: 'active' | 'locked';
  posts: { id: string }[];
}
interface Ctx extends CtxRecordBase {
  config: { name: string; rounds: Round[] };
  side: { reviews: Record<string, { excluded: boolean }> };
}
interface Glob extends GlobalRecordBase {
  players: unknown[];
}

const open: HostDb<Ctx, Glob>[] = [];
afterEach(() => {
  for (const db of open.splice(0)) db.close();
});

function tab(shared: MemoryShared, name: string) {
  const notices: Notice[] = [];
  const db = createHostDb<Ctx, Glob>({
    backend: memoryBackend(shared),
    defaultGlobal: () => ({ schema: 1, rev: 0, players: [] }),
    onNotice: (n) => notices.push(n),
    tabId: name,
  });
  open.push(db);
  return { db, notices };
}

const R = (...p: Seg[]) => ['ctx', 'x', 'config', 'rounds', ...p];
const UNLOCKED = R({ id: 'r1', status: 'active' });
const REVIEW = ['ctx', 'x', 'side', 'reviews', 'r1:p1'];
const DROPPED_ONE = { kind: 'dropped', text: '1 change was dropped: what they edited was removed in another tab.' };

/** Context x in tab A, and tab B, which hears of A's saves only when it checks (no channel). */
async function twoTabs() {
  const shared = createMemoryShared();
  const a = tab(shared, 'A');
  await a.db.ready;
  const record: Ctx = {
    id: 'x',
    schema: 1,
    epoch: 0,
    rev: 0,
    config: { name: 'X', rounds: [{ id: 'r1', status: 'active', posts: [{ id: 'p1' }, { id: 'p2' }] }] },
    side: { reviews: { 'r1:p1': { excluded: false } } },
  };
  await a.db.command('$create', { record }, ['ctx:x']);
  const b = tab(shared, 'B');
  await b.db.ready;
  return { a, b };
}

const saved = async (db: HostDb<Ctx, Glob>) => (await db.readCommitted(['ctx:x'])).get('ctx:x') as Ctx;
const posts = (rec: Ctx | undefined) => rec?.config.rounds[0].posts.map((p) => p.id);

describe("an edit's requires", () => {
  it('while what it requires is there, the edit lands as any edit does', async () => {
    const { b } = await twoTabs();
    b.db.edit([remove(R({ id: 'r1' }, 'posts', { id: 'p1' })), set(REVIEW, { excluded: true })], { requires: [UNLOCKED] });
    expect(posts(b.db.view.get().ctx.x)).toEqual(['p2']);
    await b.db.flush();
    const rec = await saved(b.db);
    expect(posts(rec)).toEqual(['p2']);
    expect(rec.side.reviews).toEqual({ 'r1:p1': { excluded: true } });
    expect(b.notices).toEqual([]);
  });

  it('when another tab took it away first, the whole edit is dropped with one notice, the removal too', async () => {
    const { a, b } = await twoTabs();
    a.db.edit([set(R({ id: 'r1' }, 'status'), 'locked')]);
    await a.db.flush();
    expect(b.db.view.get().ctx.x.config.rounds[0].status).toBe('active'); // B hasn't heard
    b.db.edit([remove(R({ id: 'r1' }, 'posts', { id: 'p1' })), unset(REVIEW)], { requires: [UNLOCKED] });
    expect(posts(b.db.view.get().ctx.x)).toEqual(['p2']); // in B's view at once, as any edit
    await b.db.flush();
    const rec = await saved(b.db);
    expect(rec.config.rounds[0].status).toBe('locked');
    expect(posts(rec)).toEqual(['p1', 'p2']);
    expect(rec.side.reviews).toEqual({ 'r1:p1': { excluded: false } });
    expect(b.notices).toEqual([DROPPED_ONE]);
    // B's view catches up with what was saved.
    expect(b.db.view.get().ctx.x.config.rounds[0].status).toBe('locked');
    expect(posts(b.db.view.get().ctx.x)).toEqual(['p1', 'p2']);
    expect(b.db.view.get().ctx.x.side.reviews).toEqual({ 'r1:p1': { excluded: false } });
  });

  it("replayed on a newer copy without it, the edit leaves the tab's view before the save drops it", async () => {
    const { a, b } = await twoTabs();
    a.db.edit([set(R({ id: 'r1' }, 'status'), 'locked')]);
    await a.db.flush();
    b.db.edit([remove(R({ id: 'r1' }, 'posts', { id: 'p1' })), unset(REVIEW)], { requires: [UNLOCKED] });
    // The re-read runs before the save (the save is queued behind it, on the next microtask):
    // B's unsaved edit is replayed on A's newer copy, which lacks the unlocked round.
    await b.db.checkFreshness();
    expect(b.db.status.get().pending).toBe(1);
    expect(b.db.view.get().ctx.x.config.rounds[0].status).toBe('locked');
    expect(posts(b.db.view.get().ctx.x)).toEqual(['p1', 'p2']);
    expect(b.db.view.get().ctx.x.side.reviews).toEqual({ 'r1:p1': { excluded: false } });
    await b.db.flush();
    expect(b.notices).toEqual([DROPPED_ONE]);
    expect(posts(await saved(b.db))).toEqual(['p1', 'p2']);
  });

  it("not there in the tab's own view: nothing is applied or queued", async () => {
    const { b } = await twoTabs();
    const before = b.db.view.get();
    b.db.edit([set(REVIEW, { excluded: true })], { requires: [R({ id: 'r2', status: 'active' })] });
    expect(b.db.view.get()).toBe(before);
    expect(b.db.status.get().pending).toBe(0);
    await b.db.flush();
    expect((await saved(b.db)).side.reviews).toEqual({ 'r1:p1': { excluded: false } });
  });

  it("in a record the edit doesn't write: refused with an error, nothing applied or queued", async () => {
    const { b } = await twoTabs();
    const before = b.db.view.get();
    b.db.edit([set(['global', 'players'], [{ id: 'q' }])], { requires: [UNLOCKED] });
    expect(b.db.view.get()).toBe(before);
    expect(b.db.status.get().pending).toBe(0);
    expect(b.notices).toEqual([
      { kind: 'error', text: "A change wasn't saved: it requires ctx.x.config.rounds.[id=r1,status=active], in a record it doesn't write." },
    ]);
    await b.db.flush();
    expect((await b.db.readCommitted(['global'])).get('global')).toBeUndefined();
  });

  it('in a record whose ops all missed in the view: read at save, so the rest lands while it is there', async () => {
    const { b } = await twoTabs();
    // The post is gone from B's view: that op misses, the registry's lands, and the round is
    // still asked at save.
    b.db.edit([set(['global', 'players'], [{ id: 'q' }]), patch(R({ id: 'r1' }, 'posts', { id: 'p9' }), { seen: true })], { requires: [UNLOCKED] });
    expect(b.db.status.get().pending).toBe(1);
    await b.db.flush();
    expect(((await b.db.readCommitted(['global'])).get('global') as Glob).players).toEqual([{ id: 'q' }]);
    expect(b.notices).toEqual([]);
  });
});
