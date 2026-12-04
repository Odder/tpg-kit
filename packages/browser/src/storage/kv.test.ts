import { describe, it, expect, afterEach, vi } from 'vitest';

/**
 * The KV layer resolves its backend (IndexedDB → localStorage → memory) from
 * globals read at import time, so each test installs its environment first and
 * then imports a fresh copy of the module.
 */

function installLocalStorage(opts: { failKeys?: string[] } = {}) {
  const store = new Map<string, string>();
  (globalThis as any).localStorage = {
    get length() {
      return store.size;
    },
    key: (i: number) => [...store.keys()][i] ?? null,
    getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
    setItem: (k: string, v: string) => {
      if (opts.failKeys?.includes(k)) throw new Error('QuotaExceededError');
      store.set(k, v);
    },
    removeItem: (k: string) => void store.delete(k),
    clear: () => store.clear(),
  };
  return store;
}

async function freshKv() {
  vi.resetModules();
  return import('./kv');
}

afterEach(() => {
  delete (globalThis as any).localStorage;
});

describe('kv (memory fallback — no IndexedDB, no localStorage)', () => {
  it('round-trips values and reports the memory backend', async () => {
    const kv = await freshKv();
    expect(await kv.kvBackend()).toBe('memory');
    expect(await kv.kvSet('a', { x: 1 })).toBe(true);
    expect(await kv.kvGet('a')).toEqual({ x: 1 });
    await kv.kvRemove('a');
    expect(await kv.kvGet('a')).toBeNull();
  });

  it('kvGetAll returns only the prefixed entries', async () => {
    const kv = await freshKv();
    await kv.kvSet('p:one', 1);
    await kv.kvSet('p:two', 2);
    await kv.kvSet('other', 3);
    const all = await kv.kvGetAll('p:');
    expect([...all.keys()].sort()).toEqual(['p:one', 'p:two']);
    expect(all.get('p:two')).toBe(2);
  });
});

describe('kv (localStorage fallback)', () => {
  it('stores JSON under the same key names', async () => {
    const store = installLocalStorage();
    const kv = await freshKv();
    expect(await kv.kvBackend()).toBe('local');
    expect(await kv.kvSet('tpg_host:working', { id: 'w' })).toBe(true);
    expect(JSON.parse(store.get('tpg_host:working')!)).toEqual({ id: 'w' });
    expect(await kv.kvGet('tpg_host:working')).toEqual({ id: 'w' });
  });

  it('reports failure (not a throw) when the quota is hit', async () => {
    installLocalStorage({ failKeys: ['big'] });
    const kv = await freshKv();
    expect(await kv.kvSet('big', 'x'.repeat(10))).toBe(false);
    expect(await kv.kvSet('small', 'ok')).toBe(true);
  });

  it('kvGetAll scans prefixed localStorage keys', async () => {
    installLocalStorage();
    const kv = await freshKv();
    await kv.kvSet('tpg_host:a', [1]);
    await kv.kvSet('tpg_host:b', [2]);
    await kv.kvSet('unrelated', [3]);
    const all = await kv.kvGetAll('tpg_host:');
    expect([...all.keys()].sort()).toEqual(['tpg_host:a', 'tpg_host:b']);
  });
});
