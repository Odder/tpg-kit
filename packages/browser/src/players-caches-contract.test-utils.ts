// The stored-format contract for ./players and ./caches: every database, version, object store, key
// path, key and value encoding they write, as literals. A changed name loses the data people have
// stored, so each is written out here rather than read from the code. storage-contract.test-utils.ts
// does the same for ./storage and ./datasets.

import { afterEach, describe, expect, it } from 'vitest';
import { type Backend, canon, clearPlatform, installPlatform, type Platform } from './golden.test-utils';
import type { FieldCacheModule, GamesCacheModule } from './caches/caches.golden.test-utils';
import { cloneHandles, fakeFolder, type OverridesModule, type TrackerStoreModule } from './players/players.golden.test-utils';

export interface ContractLocalFolder {
  pickFolder(): Promise<boolean>;
  disconnectFolder(): Promise<void>;
  listLocalPlayers(forceRefresh?: boolean): Promise<unknown[]>;
  isLocalId(id: string): boolean;
  localIdToName(id: string): string;
  /** The status now (an accessor's value, or a Readable's get()). */
  status(): string;
  name(): string | null;
}

/** Each module, imported fresh after the platform is installed (as at a page load). */
export interface LoadPlayersCaches {
  trackerStore(): Promise<TrackerStoreModule>;
  localFolder(): Promise<ContractLocalFolder>;
  games(): Promise<GamesCacheModule>;
  field(): Promise<FieldCacheModule>;
  overrides(): Promise<OverridesModule>;
}

const T0 = 1_700_000_000_000;
const g = globalThis as { window?: unknown };

const settle = async (n = 40) => {
  for (let i = 0; i < n; i++) await new Promise<void>((r) => setImmediate(r));
};

async function idbStore(p: Platform, db: string, store: string) {
  const factory = p.factory as IDBFactory;
  const conn = await new Promise<IDBDatabase>((resolve, reject) => {
    const req = factory.open(db);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  const tx = conn.transaction(store, 'readonly');
  const os = tx.objectStore(store);
  const shape = {
    version: conn.version,
    stores: [...conn.objectStoreNames],
    keyPath: os.keyPath,
    autoIncrement: os.autoIncrement,
    indexes: [...os.indexNames],
  };
  const records = await new Promise<Array<[IDBValidKey, unknown]>>((resolve, reject) => {
    const out: Array<[IDBValidKey, unknown]> = [];
    const req = os.openCursor();
    req.onsuccess = () => {
      const cur = req.result;
      if (!cur) return resolve(out);
      out.push([cur.key, cur.value]);
      cur.continue();
    };
    req.onerror = () => reject(req.error);
  });
  conn.close();
  return { shape, records };
}

const databases = async (p: Platform) => (await p.factory?.databases())?.map((d) => [d.name, d.version]);

export function playersCachesContract(load: LoadPlayersCaches): void {
  let platform: Platform;
  const on = (backend: Backend) => {
    platform = installPlatform(backend);
    return platform;
  };

  describe('the stored formats of ./players and ./caches', () => {
    afterEach(() => {
      delete g.window;
      clearPlatform();
    });

    it('tracker: IndexedDB "tpg-tracker" v1, one store "kv", out-of-line keys "index", "aliases" and "meta", values as given', async () => {
      on('idb');
      const m = await load.trackerStore();
      const index = {
        games: ['game-1'],
        servers: [''],
        users: [{ h: 'player-a', d: 'player-a', stem: 'player-a', n: 1, p: [[1.5, 2.5, [[0, '1', '2', 0, '1']]]] }],
      };
      const aliases = { 'player-a': ['player-a-alt'] };
      const meta = { sheetUrl: 'https://docs.google.com/spreadsheets/d/sheet-a/edit', importedAt: T0, durationMs: 12 };
      await m.saveIndex(index);
      await m.saveAliases(aliases);
      await m.saveMeta(meta);
      expect(await databases(platform)).toEqual([['tpg-tracker', 1]]);
      const { shape, records } = await idbStore(platform, 'tpg-tracker', 'kv');
      expect(shape).toEqual({ version: 1, stores: ['kv'], keyPath: null, autoIncrement: false, indexes: [] });
      expect(records).toEqual([
        ['aliases', aliases],
        ['index', index],
        ['meta', meta],
      ]);
      expect(platform.storage?.length).toBe(0);
      await m.clearAll();
      expect((await idbStore(platform, 'tpg-tracker', 'kv')).records).toEqual([['aliases', aliases]]);
      await m.clearEverything();
      expect((await idbStore(platform, 'tpg-tracker', 'kv')).records).toEqual([]);
      expect([await m.loadIndex(), await m.loadAliases(), await m.loadMeta()]).toEqual([null, {}, null]);
    });

    it('local folder: IndexedDB "tpg-local-folder" v1, store "handles", the folder\'s handle under "dir"; a player is "local:" + its file name', async () => {
      on('idb');
      const undo = cloneHandles();
      try {
        const folder = fakeFolder('folder-a', 'disk-a', { 'player-b.csv': 'lat,lng\n1,2', 'player-a.CSV': '', 'notes.txt': '' });
        g.window = { showDirectoryPicker: async () => folder };
        const m = await load.localFolder();
        await settle();
        expect(m.status()).toBe('disconnected');
        expect(await m.pickFolder()).toBe(true);
        expect(await databases(platform)).toEqual([['tpg-local-folder', 1]]);
        const { shape, records } = await idbStore(platform, 'tpg-local-folder', 'handles');
        expect(shape).toEqual({ version: 1, stores: ['handles'], keyPath: null, autoIncrement: false, indexes: [] });
        expect(records.map(([k, v]) => [k, canon(v)])).toEqual([['dir', canon(folder)]]);
        expect(canon(folder)).toBe('{"kind":s:"directory","name":s:"folder-a","id":s:"disk-a"}');
        expect(await m.listLocalPlayers()).toEqual([
          { discord_id: 'local:player-a.CSV', name: 'player-a', username: 'player-a', pointCount: 0 },
          { discord_id: 'local:player-b.csv', name: 'player-b', username: 'player-b', pointCount: 0 },
        ]);
        expect([m.isLocalId('local:player-a.csv'), m.isLocalId('tracker:player-a'), m.localIdToName('local:player-a.csv')]).toEqual([true, false, 'player-a']);

        // At the next page load the handle comes back from IndexedDB.
        const again = await load.localFolder();
        await settle();
        expect([again.name(), again.status()]).toEqual(['folder-a', 'connected']);
        await again.disconnectFolder();
        expect((await idbStore(platform, 'tpg-local-folder', 'handles')).records).toEqual([]);
        expect([again.name(), again.status()]).toEqual([null, 'disconnected']);
      } finally {
        undo();
      }
    });

    it('games cache: IndexedDB "tpg-games-cache" v1, store "entries", {value, expires} under the key; the TTLs', async () => {
      on('idb');
      const now = Date.now;
      Date.now = () => T0;
      try {
        const m = await load.games();
        expect(m.TTL).toEqual({ long: 1_800_000, permanent: 604_800_000, live: 60_000 });
        expect(await m.cached('games', 1000, async () => ({ list: ['game-1'] }))).toEqual({ list: ['game-1'] });
        await settle();
        expect(await databases(platform)).toEqual([['tpg-games-cache', 1]]);
        const { shape, records } = await idbStore(platform, 'tpg-games-cache', 'entries');
        expect(shape).toEqual({ version: 1, stores: ['entries'], keyPath: null, autoIncrement: false, indexes: [] });
        expect(records).toEqual([['games', { value: { list: ['game-1'] }, expires: T0 + 1000 }]]);
        expect(Object.keys(records[0][1] as object)).toEqual(['value', 'expires']);
      } finally {
        Date.now = now;
      }
    });

    it('games cache: loading it in a page frees the old "tpg_games_cache_*" localStorage keys and drops expired entries', async () => {
      const p = on('idb');
      p.storage?.setItem('tpg_games_cache_games', 'abc');
      p.storage?.setItem('tpg_settings', '{}');
      p.storage?.setItem('tpg_games_cache_round:1', 'de');
      p.storage?.setItem('tpg_games_cache', 'kept');
      // Without a window (a Worker, a test), loading touches nothing.
      await load.games();
      await settle();
      expect(p.storage?.length).toBe(4);
      expect(await databases(platform)).toEqual([]);
      g.window = {};
      const m = await load.games();
      await settle();
      expect([...(p.storage?.map.keys() ?? [])]).toEqual(['tpg_settings', 'tpg_games_cache']);
      // The bytes freed: (key + value) × 2 per key.
      p.storage?.setItem('tpg_games_cache_x', 'yz');
      expect(m.reclaimGamesCacheSpace()).toBe((17 + 2) * 2);
      expect(await databases(platform)).toEqual([['tpg-games-cache', 1]]);
    });

    it('field cache: IndexedDB "tpg-leaderboard" v1, store "field-cache", key path "slug", the record as given (typed arrays and Maps included)', async () => {
      on('idb');
      const m = await load.field();
      expect(m.COOLDOWN_MS).toBe(600_000);
      const fs = { keys: ['player-a'], strength: Float64Array.of(0.5), seedByKey: new Map([['player-a', 1]]), rows: [null] };
      const rec = { slug: 'board-a', generatedAt: T0, computedAt: T0 + 1, fs } as unknown as Parameters<FieldCacheModule['writeField']>[0];
      await m.writeField(rec);
      expect(await databases(platform)).toEqual([['tpg-leaderboard', 1]]);
      const { shape, records } = await idbStore(platform, 'tpg-leaderboard', 'field-cache');
      expect(shape).toEqual({ version: 1, stores: ['field-cache'], keyPath: 'slug', autoIncrement: false, indexes: [] });
      expect(records).toEqual([['board-a', { slug: 'board-a', generatedAt: T0, computedAt: T0 + 1, fs }]]);
      expect(await m.readField('board-a')).toEqual(rec);
    });

    it('World Cup overrides: localStorage "tpg_wc_player_overrides", the map as JSON (null kept, undefined removes the name)', async () => {
      const p = on('local');
      const m = await load.overrides();
      m.saveOverride('player-a', 'tracker:player-b');
      m.saveOverride('player-c', null);
      m.saveOverride('player-d', 'local:player-d.csv');
      m.saveOverride('player-a', undefined);
      expect([...(p.storage?.map ?? [])]).toEqual([['tpg_wc_player_overrides', '{"player-c":null,"player-d":"local:player-d.csv"}']]);
      expect(m.loadOverrides()).toEqual({ 'player-c': null, 'player-d': 'local:player-d.csv' });
    });
  });
}
