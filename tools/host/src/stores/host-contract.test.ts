// The host store's stored-format contract, beside @tpg-kit/browser/host's
// (packages/browser/src/host/host-contract.test.ts): every key, database, object store, record
// key and channel name the store itself reads or writes, and the page's `?ctx=`, written out as literals. A changed name
// loses a host's competitions, or the tab it had open, so each one is spelled here rather than read from
// the code (the database is @tpg-kit/host-db's DB_NAME, STORE and CHANNEL_NAME).
import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { afterEach, describe, expect, it, vi } from 'vitest';

class MapStorage {
  readonly map = new Map<string, string>();
  get length(): number {
    return this.map.size;
  }
  key(i: number): string | null {
    return [...this.map.keys()][i] ?? null;
  }
  getItem(k: string): string | null {
    return this.map.has(k) ? (this.map.get(k) as string) : null;
  }
  setItem(k: string, v: string): void {
    this.map.set(k, String(v));
  }
  removeItem(k: string): void {
    this.map.delete(k);
  }
  clear(): void {
    this.map.clear();
  }
}

const g = globalThis as Record<string, unknown>;

afterEach(() => {
  vi.restoreAllMocks();
});

describe('the host store keeps its stored names', () => {
  it('its tab and browser keys, its database and its channels', async () => {
    const factory = new IDBFactory();
    const local = new MapStorage();
    const session = new MapStorage();
    g.indexedDB = factory;
    g.IDBKeyRange = IDBKeyRange;
    Object.defineProperty(g, 'localStorage', { configurable: true, writable: true, value: local });
    Object.defineProperty(g, 'sessionStorage', { configurable: true, writable: true, value: session });
    local.setItem('tpg_host_v2', '1');
    const Real = globalThis.BroadcastChannel;
    const channels: string[] = [];
    g.BroadcastChannel = class extends Real {
      constructor(name: string) {
        super(name);
        channels.push(name);
      }
    };
    try {
      vi.resetModules();
      const host = await import('./host');
      await host.startHostStore();
      host.createContextFromConfig({ ...host.contexts()[0], id: 'ctx-a', name: 'Context a' });
      await host.flushHost();
      await new Promise((r) => setTimeout(r, 25));
      expect(host.activeContextId()).toBe('ctx-a');

      // Which context this tab shows (sessionStorage), and the last one this browser opened.
      expect(JSON.parse(session.getItem('tpg_host_tab') ?? 'null')).toEqual({ ctx: 'ctx-a' });
      expect(local.getItem('tpg_host_last_ctx')).toBe('ctx-a');
      expect([...local.map.keys()]).toEqual(['tpg_host_v2', 'tpg_host_last_ctx']);
      expect([...session.map.keys()]).toEqual(['tpg_host_tab']);

      // The host database: tpg-host v1, one store `records`, keyed ctx:<id>, global, index and meta.
      // Beside it the v1 store, tpg-kv, which the store only reads (an older tab's late saves,
      // @tpg-kit/browser/host's recoverLateV1Writes).
      expect((await factory.databases()).map((d) => [d.name, d.version]).sort()).toEqual([
        ['tpg-host', 1],
        ['tpg-kv', 1],
      ]);
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const req = factory.open('tpg-host');
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
      expect([...db.objectStoreNames]).toEqual(['records']);
      const keys = await new Promise<IDBValidKey[]>((resolve, reject) => {
        const req = db.transaction('records', 'readonly').objectStore('records').getAllKeys();
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
      db.close();
      expect(keys).toEqual(['ctx:ctx-a', 'global', 'index', 'meta']);

      // The tabs' channel, and the one the v1 tabs announce their saves on.
      expect(channels).toEqual(['tpg-host', 'tpg_host_data']);

      // The page's ?ctx= names the context a tab opens on, before the tab's and the browser's last.
      host.createContextFromConfig({ ...host.contexts()[0], id: 'ctx-b', name: 'Context b' });
      await host.flushHost();
      await new Promise((r) => setTimeout(r, 25));
      expect(local.getItem('tpg_host_last_ctx')).toBe('ctx-b');
      const url = window.location.href;
      window.history.replaceState(null, '', '/host/round?ctx=ctx-a');
      try {
        vi.resetModules();
        const second = await import('./host');
        await second.startHostStore();
        expect(second.activeContextId()).toBe('ctx-a');
      } finally {
        window.history.replaceState(null, '', url);
      }
    } finally {
      g.BroadcastChannel = Real;
    }
  });
});
