// The view store: the call shapes db.ts uses, as immutable snapshots behind a Readable.
import { describe, expect, it } from 'vitest';
import { batch, createSignal, createStore, produce, reconcile, unwrap } from './view-store';

interface Item {
  id: string;
  n?: number;
  tags?: string[];
}
interface Root {
  a: { items: Item[]; note?: string; deep?: { x?: number } };
  b: { items: Item[] };
  map: Record<string, { v: number } | undefined>;
}

const fresh = (): Root => ({
  a: {
    items: [
      { id: 'i1', n: 1 },
      { id: 'i2', n: 2 },
      { id: 'i3', n: 3 },
    ],
    note: 'n',
  },
  b: { items: [{ id: 'j1' }] },
  map: { k1: { v: 1 }, k2: { v: 2 } },
});

function deepFreeze<T>(v: T): T {
  if (v && typeof v === 'object' && !Object.isFrozen(v)) {
    Object.freeze(v);
    for (const k of Object.keys(v)) deepFreeze((v as Record<string, unknown>)[k]);
  }
  return v;
}

function store() {
  const [state, setState, view] = createStore<Root>(deepFreeze(fresh()));
  const published: Root[] = [];
  view.subscribe((s) => published.push(deepFreeze(s)));
  return { state, setState, view, published };
}

describe('createStore', () => {
  it('has a live, read-only root that reads the newest snapshot', () => {
    const { state, setState, view } = store();
    const before = state.a;
    setState('a', reconcile({ items: [] }));
    expect(state.a).toBe(view.get().a);
    expect(state.a).not.toBe(before);
    expect('a' in state).toBe(true);
    expect(Object.keys(state)).toEqual(['a', 'b', 'map']);
    expect(() => {
      (state as { a: unknown }).a = {};
    }).toThrow(/read-only/);
  });

  it('reconcile puts a value at a path by reference, copying only the nodes above it', () => {
    const { setState, view, published } = store();
    const first = view.get();
    const next = { v: 9 };
    setState('map', 'k1', reconcile(next));
    const now = view.get();
    expect(published).toHaveLength(1);
    expect(now.map.k1).toBe(next);
    expect(now.map.k2).toBe(first.map.k2);
    expect(now.a).toBe(first.a);
    expect(first.map.k1).toEqual({ v: 1 }); // the old snapshot is as it was
    setState('map', 'k2', reconcile(undefined));
    expect('k2' in view.get().map).toBe(false);
  });

  it('produce copies what it writes and nothing else', () => {
    const { setState, view, published } = store();
    const first = view.get();
    setState(
      produce((root: Root) => {
        root.a.items[1].n = 20;
      }),
    );
    const now = view.get();
    expect(published).toHaveLength(1);
    expect(now.a.items[1]).toEqual({ id: 'i2', n: 20 });
    expect(now.a.items[0]).toBe(first.a.items[0]);
    expect(now.a.items[2]).toBe(first.a.items[2]);
    expect(now.b).toBe(first.b);
    expect(now.map).toBe(first.map);
    expect(first.a.items[1].n).toBe(2);
  });

  it('publishes nothing for a draft that wrote nothing, or wrote what was there', () => {
    const { setState, view, published } = store();
    const first = view.get();
    setState(
      produce((root: Root) => {
        void root.a.items.find((i) => i.id === 'i2');
        root.a.note = 'n';
        root.a.items[0].n = 1;
      }),
    );
    expect(published).toHaveLength(0);
    expect(view.get()).toBe(first);
  });

  it('handles array edits the way db.ts makes them: push, splice, a move, a delete', () => {
    const { setState, view } = store();
    const first = view.get();
    setState(
      produce((root: Root) => {
        const items = root.a.items;
        items.splice(0, 1); // remove i1
        const [moved] = items.splice(0, 1); // take i2 out…
        moved.n = 22; // …change it…
        items.splice(items.length, 0, moved); // …and put it back at the end
        items.push({ id: 'i4' });
        items.splice(0, 0, { id: 'i0' });
        delete root.map.k1;
      }),
    );
    const now = view.get();
    expect(now.a.items).toEqual([{ id: 'i0' }, { id: 'i3', n: 3 }, { id: 'i2', n: 22 }, { id: 'i4' }]);
    expect(now.a.items[1]).toBe(first.a.items[2]); // moved but untouched: the same object
    expect(Object.keys(now.map)).toEqual(['k2']);
    expect(() => structuredClone(now)).not.toThrow(); // no draft left behind
    expect(first.a.items.map((i) => i.id)).toEqual(['i1', 'i2', 'i3']);
  });

  it('a draft reads like the plain object it stands for', () => {
    const { setState } = store();
    setState(
      produce((root: Root) => {
        expect(Array.isArray(root.a.items)).toBe(true);
        expect(Object.keys(root.a)).toEqual(['items', 'note']);
        expect('note' in root.a).toBe(true);
        expect(JSON.stringify(root.b)).toBe('{"items":[{"id":"j1"}]}');
        const keys: string[] = [];
        for (const k in root.map) keys.push(k);
        expect(keys).toEqual(['k1', 'k2']);
        expect(root.a.items.map((i) => i.id)).toEqual(['i1', 'i2', 'i3']);
      }),
    );
  });

  it('keeps a key assigned undefined (as plain objects do); delete removes it', () => {
    const { setState, view } = store();
    setState(
      produce((root: Root) => {
        root.a.note = undefined;
        root.a.deep = {};
        root.a.deep.x = 1;
      }),
    );
    expect(Object.keys(view.get().a)).toEqual(['items', 'note', 'deep']);
    expect(view.get().a.note).toBeUndefined();
    expect(view.get().a.deep).toEqual({ x: 1 });
    setState(
      'a',
      produce((a: Root['a']) => {
        delete a.note;
      }),
    );
    expect(Object.keys(view.get().a)).toEqual(['items', 'deep']);
  });

  it('keeps what a draft wrote before it threw, publishes it, then rethrows', () => {
    const { setState, view, published } = store();
    expect(() =>
      setState(
        produce((root: Root) => {
          root.a.note = 'half';
          throw new Error('stop');
        }),
      ),
    ).toThrow('stop');
    expect(view.get().a.note).toBe('half');
    expect(published).toHaveLength(1);
  });

  it('does not call produce on a node that is not an object', () => {
    const { setState, published } = store();
    let called = false;
    setState(
      'map',
      'k9',
      produce(() => {
        called = true;
      }),
    );
    expect(called).toBe(false);
    expect(published).toHaveLength(0);
  });

  it('finishes drafts inside an assigned value, cycles included', () => {
    const { setState, view } = store();
    setState(
      produce((root: Root) => {
        const holder: { item?: Item; self?: unknown } = { item: root.a.items[0] };
        holder.self = holder;
        (root.map as Record<string, unknown>).k3 = holder;
      }),
    );
    const holder = view.get().map.k3 as unknown as { item: Item; self: unknown };
    expect(holder.item).toBe(view.get().a.items[0]);
    expect(holder.self).toBe(holder);
  });
});

describe('batch and createSignal', () => {
  it('publishes each store and signal once, when the outermost batch ends, first-written first', () => {
    const [, setA, viewA] = createStore({ x: 0 });
    const [, setB, viewB] = createStore({ y: 0 });
    const [count, setCount, countView] = createSignal(0);
    const log: string[] = [];
    viewA.subscribe((s) => log.push(`a${s.x}`));
    viewB.subscribe((s) => log.push(`b${s.y}`));
    countView.subscribe((c) => log.push(`c${c}`));
    batch(() => {
      setB(reconcile({ y: 1 }));
      setA(reconcile({ x: 1 }));
      setCount(1);
      batch(() => {
        setA(reconcile({ x: 2 }));
        setCount((c) => c + 1);
      });
      expect(log).toEqual([]); // nothing until the outermost batch ends…
      expect(viewA.get().x).toBe(2); // …but reads see the newest value
      expect(count()).toBe(2);
      expect(countView.get()).toBe(2);
    });
    expect(log).toEqual(['b1', 'a2', 'c2']);
  });

  it('a signal outside a batch publishes on every change, not on the same value', () => {
    const [, set, view] = createSignal<{ n: number }>({ n: 0 });
    const seen: number[] = [];
    view.subscribe((v) => seen.push(v.n));
    set({ n: 1 });
    set((p) => ({ ...p, n: p.n + 1 }));
    set((p) => p);
    expect(seen).toEqual([1, 2]);
  });

  it('a subscriber that throws does not stop the other publishes; the first error is rethrown', () => {
    const [, setA, viewA] = createStore({ x: 0 });
    const [, setB, viewB] = createStore({ y: 0 });
    viewA.subscribe(() => {
      throw new Error('a failed');
    });
    let b = 0;
    viewB.subscribe((s) => {
      b = s.y;
    });
    expect(() =>
      batch(() => {
        setA(reconcile({ x: 1 }));
        setB(reconcile({ y: 1 }));
      }),
    ).toThrow('a failed');
    expect(b).toBe(1);
  });

  it('unwrap is the identity', () => {
    const v = { a: 1 };
    expect(unwrap(v)).toBe(v);
  });
});
