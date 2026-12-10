// createTargetStore keeps its targets in the storage it's given: it reads and writes that storage,
// the legacy keys included, and never the localStorage global. The goldens
// (target-store.equivalence.test.tsx) pin what it keeps and how; this pins where.
import { createRoot, flush } from 'solid-js';
import { afterEach, describe, expect, it } from 'vitest';
import { createTargetStore, type WidgetStorage } from './index';

const EIFFEL = '48.8584, 2.2945';
const COLOSSEUM = '41.8902, 12.4922';

function memory(seed: Record<string, string>): { storage: WidgetStorage; map: Map<string, string> } {
  const map = new Map(Object.entries(seed));
  return {
    map,
    storage: {
      getItem: (key) => map.get(key) ?? null,
      setItem: (key, value) => void map.set(key, value),
      removeItem: (key) => void map.delete(key),
    },
  };
}

const settle = () => new Promise<void>((r) => setTimeout(r, 0));

afterEach(() => localStorage.clear());

describe('createTargetStore', () => {
  it('reads and writes only the storage it is given', async () => {
    // the global holds keys of its own, which the store must neither read nor touch
    localStorage.setItem('tpg_closest_targets', JSON.stringify([{ id: 'global', input: COLOSSEUM, lineEndInput: '' }]));
    localStorage.setItem('tpg_closest_target_mode', JSON.stringify({ mode: 'circle', circleRadius: 9 }));
    const before = JSON.stringify({ ...localStorage });
    const { storage, map } = memory({
      tpg_closest_targets: JSON.stringify([{ id: 'mine', input: EIFFEL, lineEndInput: '' }]),
      tpg_closest_target_mode: JSON.stringify({ mode: 'line', circleRadius: 40 }),
    });
    // The store is made under a root, as a page makes it at its setup, and used from outside it,
    // as a page's handlers do: a write from inside the root's own run is refused.
    const [s, dispose] = createRoot((d) => [createTargetStore('tpg_closest', storage), d] as const);
    s.loadTargets();
    s.loadTargetModeSettings();
    flush();
    expect(s.targets.map((t) => t.id)).toEqual(['mine']);
    expect([s.targetMode(), s.circleRadius()]).toEqual(['line', 40]);
    s.updateTargetLineEnd('mine', COLOSSEUM);
    s.setTargetMode('point');
    s.saveTargetModeSettings();
    s.setProvenance({ kind: 'board', slug: 'example-board', title: 'Example board', index: 2, live: false, sig: 'sig-a' });
    await settle();
    expect(JSON.parse(map.get('tpg_closest_targets')!)).toEqual([{ id: 'mine', input: EIFFEL, lineEndInput: COLOSSEUM }]);
    expect(JSON.parse(map.get('tpg_closest_target_mode')!)).toEqual({ mode: 'point', circleRadius: 40 });
    expect(JSON.parse(map.get('tpg_closest_target_prov')!)).toMatchObject({ kind: 'board', slug: 'example-board' });
    s.setProvenance(null);
    expect(map.has('tpg_closest_target_prov')).toBe(false);
    dispose();
    expect(JSON.stringify({ ...localStorage })).toBe(before);
  });

  it('migrates the legacy keys from that storage too', async () => {
    localStorage.setItem('tpg_target_coords', COLOSSEUM);
    localStorage.setItem('tpg_targets', JSON.stringify([{ id: 'global', input: COLOSSEUM }]));
    const closest = memory({ tpg_target_coords: EIFFEL, tpg_closest_line_end: COLOSSEUM });
    const midpoint = memory({ tpg_targets: JSON.stringify([{ id: 'shared', input: EIFFEL, lineEndInput: COLOSSEUM }]) });
    const [a, b, dispose] = createRoot(
      (d) => [createTargetStore('tpg_closest', closest.storage), createTargetStore('tpg_midpoint', midpoint.storage), d] as const,
    );
    a.loadTargets();
    b.loadTargets();
    flush();
    expect(a.targets.map((t) => [t.input, t.lineEndInput])).toEqual([[EIFFEL, COLOSSEUM]]);
    expect(b.targets.map((t) => [t.id, t.input, t.lineEndInput])).toEqual([['shared', EIFFEL, '']]);
    await settle();
    expect(JSON.parse(closest.map.get('tpg_closest_targets')!)).toMatchObject([{ input: EIFFEL, lineEndInput: COLOSSEUM }]);
    expect(JSON.parse(midpoint.map.get('tpg_midpoint_targets')!)).toEqual([{ id: 'shared', input: EIFFEL, lineEndInput: '' }]);
    dispose();
    expect(localStorage.getItem('tpg_closest_targets')).toBeNull();
    expect(localStorage.getItem('tpg_midpoint_targets')).toBeNull();
  });
});

// Two calls in one tick: the store shows the first one's write only at the flush, so the second
// must not go by what the store shows (held-saves.test.tsx has the same with a tick Solid holds).
describe('createTargetStore, two calls in one tick', () => {
  it('never removes the last target: of two, two removes leave one, and that one is what is saved', async () => {
    const { storage, map } = memory({});
    const [s, dispose] = createRoot((d) => [createTargetStore('tpg_closest', storage), d] as const);
    const first = s.targets[0].id;
    const second = s.addTarget().id;
    flush();
    expect(s.targets.map((t) => t.id)).toEqual([first, second]);
    s.removeTarget(first);
    s.removeTarget(second);
    await settle();
    expect(s.targets.map((t) => t.id)).toEqual([second]);
    expect(JSON.parse(map.get('tpg_closest_targets')!)).toEqual([{ id: second, input: '', lineEndInput: '' }]);
    dispose();
  });

  it('addTarget returns the entry it added: a coordinate set by its id, before the list shows it, lands on it', async () => {
    const { storage, map } = memory({});
    const [s, dispose] = createRoot((d) => [createTargetStore('tpg_closest', storage), d] as const);
    const first = s.targets[0].id;
    // what TargetCard does with a pasted coordinate once every entry is taken: add one, and fill it
    const added = s.addTarget();
    expect(added).toEqual({ id: added.id, input: '', coord: null, lineEndInput: '', lineEnd: null });
    expect(added.id).not.toBe(first);
    s.updateTargetInput(added.id, EIFFEL);
    await settle();
    expect(s.targets.map((t) => [t.id, t.input])).toEqual([
      [first, ''],
      [added.id, EIFFEL],
    ]);
    expect(JSON.parse(map.get('tpg_closest_targets')!)).toEqual([
      { id: first, input: '', lineEndInput: '' },
      { id: added.id, input: EIFFEL, lineEndInput: '' },
    ]);
    dispose();
  });
});
