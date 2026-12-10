// @vitest-environment node
import { describe, it, expect, afterEach, vi } from 'vitest';
import { hearFreshSolid } from '../../../../tooling/vitest/solid-diagnostics.test-utils';

/**
 * setups.ts reads storage at import time (index, active setup), and the KV
 * layer picks its backend from globals — so each test installs storage first
 * and imports a fresh copy. No IndexedDB in node: rosters land in the KV
 * layer's localStorage fallback under the same key names.
 */

function fakeStorage() {
  const store = new Map<string, string>();
  return {
    store,
    api: {
      get length() {
        return store.size;
      },
      key: (i: number) => [...store.keys()][i] ?? null,
      getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
      setItem: (k: string, v: string) => void store.set(k, String(v)),
      removeItem: (k: string) => void store.delete(k),
      clear: () => store.clear(),
    },
  };
}

async function fresh(seed: Record<string, string> = {}, session: Record<string, string> = {}) {
  const local = fakeStorage();
  const sess = fakeStorage();
  for (const [k, v] of Object.entries(seed)) local.store.set(k, v);
  for (const [k, v] of Object.entries(session)) sess.store.set(k, v);
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, writable: true, value: local.api });
  Object.defineProperty(globalThis, 'sessionStorage', { configurable: true, writable: true, value: sess.api });
  vi.resetModules();
  await hearFreshSolid(); // the module's copy of Solid, under the check after each test
  const mod = await import('./setups');
  // The module's own copy of Solid: a test that reads a signal straight after an action flushes first.
  const { flush } = await import('solid-js');
  return { mod, flush, local: local.store, session: sess.store };
}

afterEach(() => {
  delete (globalThis as any).localStorage;
  delete (globalThis as any).sessionStorage;
});

describe('lab setups', () => {
  it('treats pre-setups state as the default setup under the old key names', async () => {
    const { mod } = await fresh();
    expect(mod.setups().map((s) => s.id)).toEqual(['default']);
    expect(mod.activeSetupId()).toBe('default');
    expect(mod.setupPrefix('default')).toBe('tpg_labs_analysis');
    expect(mod.pickerKey('default', 'a')).toBe('labs_analysis_dataset');
    expect(mod.pickerKey('default', 'b')).toBe('labs_analysis_dataset_b');
    expect(mod.ownedLocalKeys('default')).toContain('tpg_labs_analysis_targets');
    expect(mod.ownedLocalKeys('default')).toContain('tpg_labs_analysis_roster');
  });

  it('gives new setups their own slots and never the legacy roster key', async () => {
    const { mod } = await fresh();
    const keys = mod.ownedLocalKeys('abc');
    expect(keys).toContain('tpg_labs_analysis@abc_targets');
    expect(keys).toContain('tpg_selection_labs_analysis@abc_dataset');
    expect(keys).toContain('tpg_csv_labs_analysis@abc_dataset_b');
    expect(keys).not.toContain('tpg_labs_analysis_roster');
    expect(keys.every((k) => k.includes('@abc'))).toBe(true);
  });

  it('creates, activates per tab, and hands the entry to exactly one mount', async () => {
    const { mod, flush, local, session } = await fresh();
    const id = mod.createSetup();
    flush();
    expect(mod.activeSetupId()).toBe(id);
    expect(session.get('tpg_labs_analysis_active')).toBe(id);
    expect(local.get('tpg_labs_analysis_last')).toBe(id);
    expect(mod.takeSetupEntry()).toBe('new');
    expect(mod.takeSetupEntry()).toBe('load');
    expect(mod.setups()[0].id).toBe(id); // most recently used first
  });

  it('opens the tab’s own setup before the last-used one', async () => {
    const index = JSON.stringify([
      { id: 'default', name: '', createdAt: 1, usedAt: 1 },
      { id: 'b', name: 'B', createdAt: 2, usedAt: 2 },
      { id: 'c', name: 'C', createdAt: 3, usedAt: 3 },
    ]);
    const a = await fresh({ tpg_labs_analysis_setups: index, tpg_labs_analysis_last: 'b' }, { tpg_labs_analysis_active: 'default' });
    expect(a.mod.activeSetupId()).toBe('default');
    const b = await fresh({ tpg_labs_analysis_setups: index, tpg_labs_analysis_last: 'b' });
    expect(b.mod.activeSetupId()).toBe('b');
    const c = await fresh({ tpg_labs_analysis_setups: index, tpg_labs_analysis_last: 'gone' });
    expect(c.mod.activeSetupId()).toBe('c');
  });

  it('duplicates every slot, including a roster still in the legacy slot', async () => {
    const roster = JSON.stringify([{ id: 'p1', name: 'Ann', color: '#fff', members: [] }]);
    const { mod, local } = await fresh({
      tpg_labs_analysis_targets: '[{"id":"t","input":"60,25","lineEndInput":""}]',
      tpg_labs_analysis_setup: '{"mode":"midpoint","antipodeRadius":5,"midMinPairKm":0}',
      tpg_selection_labs_analysis_dataset: '{"mode":"user","discordId":"42"}',
      tpg_labs_analysis_roster: roster,
    });
    const id = await mod.duplicateSetup('default');
    expect(id).toBeTruthy();
    expect(local.get(`tpg_labs_analysis@${id}_targets`)).toBe(local.get('tpg_labs_analysis_targets'));
    expect(local.get(`tpg_labs_analysis@${id}_setup`)).toContain('midpoint');
    expect(local.get(`tpg_selection_labs_analysis@${id}_dataset`)).toContain('"42"');
    expect(JSON.parse(local.get(`labs_analysis_roster:${id}`)!)).toEqual(JSON.parse(roster));
    expect(mod.activeSetupId()).toBe(id);
    expect(mod.takeSetupEntry()).toBe('duplicate');
  });

  it('keeps an auto-named copy auto, and suffixes a named one', async () => {
    const { mod } = await fresh();
    const auto = await mod.duplicateSetup('default');
    expect(mod.setups().find((s) => s.id === auto)!.name).toBe('');
    mod.renameSetup('default', 'Scandi');
    const named = await mod.duplicateSetup('default');
    expect(mod.setups().find((s) => s.id === named)!.name).toBe('Scandi (copy)');
  });

  it('deletes a setup with its slots and moves the tab to the most recent other', async () => {
    const { mod, local } = await fresh();
    const a = mod.createSetup();
    local.set(`tpg_labs_analysis@${a}_targets`, '[]');
    local.set(`labs_analysis_roster:${a}`, '[]');
    const b = mod.createSetup();
    mod.switchSetup(a);
    mod.deleteSetup(a);
    await Promise.resolve();
    expect(local.has(`tpg_labs_analysis@${a}_targets`)).toBe(false);
    expect(local.has(`labs_analysis_roster:${a}`)).toBe(false);
    expect(mod.setups().some((s) => s.id === a)).toBe(false);
    expect(mod.activeSetupId()).toBe(b);
  });

  it('never deletes the last setup', async () => {
    const { mod } = await fresh();
    mod.deleteSetup('default');
    expect(mod.setups().map((s) => s.id)).toEqual(['default']);
  });

  it('names: user name, then the linked game, then its number — a lone unnamed setup is just "Setup"', async () => {
    const { mod } = await fresh();
    const base = { id: 'x', name: '', seq: 3, createdAt: 0, usedAt: 0 };
    expect(mod.displayName(base)).toBe('Setup 3');
    const game = { ...base, summary: { mode: 'closest' as const, target: 't', data: 'd', game: 'Scandinavia TPG' } };
    expect(mod.displayName(game)).toBe('Scandinavia TPG');
    expect(mod.displayName({ ...game, name: 'Mine' })).toBe('Mine');
    expect(mod.headerName(game, 1)).toBe('Setup');
    expect(mod.headerName(game, 2)).toBe('Scandinavia TPG');
    expect(mod.headerName({ ...base, name: 'Mine' }, 1)).toBe('Mine');
  });

  it('skips index writes when the summary has not changed', async () => {
    const { mod, local } = await fresh();
    const sum = { mode: 'closest' as const, target: '🇫🇮 Finland', data: '12 players' };
    mod.updateSetupSummary('default', sum);
    const written = local.get('tpg_labs_analysis_setups');
    local.set('tpg_labs_analysis_setups', 'sentinel');
    mod.updateSetupSummary('default', { ...sum });
    expect(local.get('tpg_labs_analysis_setups')).toBe('sentinel');
    expect(JSON.parse(written!)[0].summary).toEqual(sum);
  });

  it('numbers setups in creation order and never renumbers the rest on delete', async () => {
    const { mod, flush } = await fresh();
    const a = mod.createSetup();
    const b = mod.createSetup();
    const seq = (id: string) => {
      flush();
      return mod.setups().find((s) => s.id === id)!.seq;
    };
    expect(seq('default')).toBe(1);
    expect(seq(a)).toBe(2);
    expect(seq(b)).toBe(3);
    mod.deleteSetup(b);
    expect(seq(mod.createSetup())).toBe(3);
    mod.deleteSetup(a);
    flush();
    expect(
      mod
        .setups()
        .map((s) => s.seq)
        .sort(),
    ).toEqual([1, 3]);
  });

  it('ignores summaries for a setup that no longer exists (no write, no loop)', async () => {
    const { mod, local } = await fresh();
    const before = local.get('tpg_labs_analysis_setups');
    mod.updateSetupSummary('gone', { mode: 'closest', target: 't', data: 'd' });
    expect(local.get('tpg_labs_analysis_setups')).toBe(before);
  });

  it('passes a queued share to the next mount exactly once', async () => {
    const { mod } = await fresh();
    mod.queueForNextMount({ v: 1 });
    expect(mod.takeQueued()).toEqual({ v: 1 });
    expect(mod.takeQueued()).toBeNull();
  });
});
