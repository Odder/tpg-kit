import { describe, it, expect } from 'vitest';
import { applyOp, diffById, diffValues, OpMiss, set, unset, patch, insert, upsert, ensure, remove, move, addValue, removeValue, type Op } from './ops';

const root = () => ({
  ctx: {
    c1: {
      id: 'c1',
      epoch: 1,
      rev: 1,
      config: {
        name: 'A',
        teams: [
          { id: 't1', name: 'One', memberIds: ['p1'] },
          { id: 't2', memberIds: ['p2'] },
        ],
        codes: ['FR'],
      } as Record<string, any>,
    },
  } as Record<string, any>,
  global: { rev: 1, players: [{ id: 'p1', nickname: 'Al' }] },
});

const run = (r: ReturnType<typeof root>, ...ops: Op[]) => {
  for (const op of ops) applyOp(r, op);
  return r;
};
const C = (...p: (string | Record<string, string>)[]) => ['ctx', 'c1', 'config', ...p];

describe('applyOp', () => {
  it('sets, and deletes on undefined (never stores an undefined)', () => {
    const r = run(root(), set(C('season'), 3), set(C('name'), undefined));
    expect(r.ctx.c1.config.season).toBe(3);
    expect('name' in r.ctx.c1.config).toBe(false);
  });

  it('addresses array elements by id, never by position', () => {
    const r = run(root(), set(C('teams', { id: 't2' }, 'name'), 'Two'));
    expect(r.ctx.c1.config.teams[1].name).toBe('Two');
  });

  it('creates missing objects below the record, never the record itself', () => {
    const r = run(root(), set(C('pings', 'overrides', 'p1'), false));
    expect(r.ctx.c1.config.pings).toEqual({ overrides: { p1: false } });
    expect(() => applyOp(root(), set(['ctx', 'gone', 'config', 'name'], 'x'))).toThrow(OpMiss);
  });

  it('misses when a selector matches nothing', () => {
    expect(() => applyOp(root(), set(C('teams', { id: 'nope' }, 'name'), 'x'))).toThrow(OpMiss);
  });

  it('patches shallowly; undefined removes a key', () => {
    const r = run(root(), patch(C('teams', { id: 't1' }), { name: undefined, color: 'red' }));
    expect(r.ctx.c1.config.teams[0]).toEqual({ id: 't1', memberIds: ['p1'], color: 'red' });
  });

  it('inserts after an anchor, at the start, or at the end — and is idempotent by id', () => {
    const r = run(
      root(),
      insert(C('teams'), { id: 't3', memberIds: [] }, { id: 't1' }),
      insert(C('teams'), { id: 't0', memberIds: [] }, null),
      insert(C('teams'), { id: 't9', memberIds: [] }),
      insert(C('teams'), { id: 't3', memberIds: ['dup'] }),
    );
    expect(r.ctx.c1.config.teams.map((t: { id: string }) => t.id)).toEqual(['t0', 't1', 't3', 't2', 't9']);
    expect(r.ctx.c1.config.teams[2].memberIds).toEqual([]);
  });

  it('upserts, ensures (first writer wins), removes and moves', () => {
    const r = run(
      root(),
      upsert(['global', 'players'], { id: 'p1' }, { id: 'p1', nickname: 'Alice' }),
      upsert(['global', 'players'], { id: 'p2' }, { id: 'p2', nickname: 'Bob' }),
      ensure(['global', 'players'], { id: 'p2' }, { id: 'p2', nickname: 'NOT BOB' }),
      remove(C('teams', { id: 't1' })),
      remove(C('teams', { id: 'already-gone' })),
      insert(C('teams'), { id: 't3', memberIds: [] }),
      move(C('teams', { id: 't3' }), null),
    );
    expect(r.global.players).toEqual([
      { id: 'p1', nickname: 'Alice' },
      { id: 'p2', nickname: 'Bob' },
    ]);
    expect(r.ctx.c1.config.teams.map((t: { id: string }) => t.id)).toEqual(['t3', 't2']);
  });

  it('treats primitive arrays as sets', () => {
    const r = run(root(), addValue(C('codes'), 'DE'), addValue(C('codes'), 'FR'), removeValue(C('codes'), 'FR'));
    expect(r.ctx.c1.config.codes).toEqual(['DE']);
  });

  it('a remove on a deleted record is still a miss (the edit is about a gone context)', () => {
    expect(() => applyOp(root(), remove(['ctx', 'gone', 'config', 'teams', { id: 't1' }]))).toThrow(OpMiss);
  });

  it('refuses to replace a whole record', () => {
    expect(() => applyOp(root(), set(['ctx', 'c1'], {}))).toThrow(OpMiss);
    expect(() => applyOp(root(), unset(['global']))).toThrow(OpMiss);
  });
});

describe('diffById', () => {
  const a = { id: 'a', v: 1 },
    b = { id: 'b', v: 2 },
    c = { id: 'c', v: 3 };

  it('turns a whole new list into the edits between them', () => {
    const prev = [a, b, c];
    const next = [{ ...a, v: 9 }, c, { id: 'd', v: 4 }];
    const r = { ctx: { x: { config: { list: structuredClone(prev) } } } };
    const ops = diffById(['ctx', 'x', 'config', 'list'], prev, next);
    for (const op of ops) applyOp(r, op);
    expect(r.ctx.x.config.list).toEqual(next);
    // No edit touches c (unchanged) — so another tab's edit to c survives.
    expect(ops.some((o) => JSON.stringify(o.path).includes('"c"') && o.op === 'set')).toBe(false);
  });

  it('keeps a concurrent edit to an element it did not change', () => {
    const prev = [a, b];
    const next = [a, b, c];
    const stored = { ctx: { x: { config: { list: [a, { id: 'b', v: 22 }] } } } }; // another tab edited b
    for (const op of diffById(['ctx', 'x', 'config', 'list'], prev, next)) applyOp(stored, op);
    expect(stored.ctx.x.config.list).toEqual([a, { id: 'b', v: 22 }, c]);
  });

  it('reorders', () => {
    const prev = [a, b, c];
    const next = [c, a, b];
    const r = { ctx: { x: { config: { list: structuredClone(prev) } } } };
    for (const op of diffById(['ctx', 'x', 'config', 'list'], prev, next)) applyOp(r, op);
    expect(r.ctx.x.config.list.map((x) => x.id)).toEqual(['c', 'a', 'b']);
  });

  it('diffValues adds and removes members only', () => {
    expect(diffValues(['global', 'x'], ['a', 'b'], ['b', 'c'])).toEqual([
      { op: 'removeValue', path: ['global', 'x'], value: 'a' },
      { op: 'addValue', path: ['global', 'x'], value: 'c' },
    ]);
  });
});
