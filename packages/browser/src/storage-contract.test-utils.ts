// The stored-format contract: every key, database, version, object store and value encoding this
// part of @tpg-kit/browser writes, as literals. A changed key loses the data people have stored, so
// each one is written out here rather than read from the code.

import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Dataset } from '@tpg-kit/import';
import { type Backend, clearPlatform, installPlatform, type Platform } from './golden.test-utils';

export interface ContractModules {
  kv: {
    kvSet(key: string, value: unknown): Promise<boolean>;
    kvGetAll(prefix: string): Promise<Map<string, unknown>>;
  };
  store: {
    DATASET_INDEX_KEY: string;
    newDatasetId(): string;
    saveDataset(ds: Dataset, placed: number, positions?: { lat: ArrayLike<number>; lng: ArrayLike<number> }): Promise<boolean>;
    loadDataset(id: string): Promise<{ ds: Dataset; lat?: Float64Array; lng?: Float64Array } | null>;
  };
  legacy: {
    LEGACY_FILES_KEY: string;
    migrateLegacyFiles(): Promise<{ files: number; points: number }>;
  };
  sources: {
    EDITOR_FILES_KEY: string;
    pushDatasetRecent(entry: { kind: 'player' | 'community' | 'file'; id: string; name: string }): unknown[];
  };
  csv: {
    saveToStorage(key: string, content: string, filename?: string | null): boolean;
  };
  inventory: {
    APPROX_QUOTA_BYTES: number;
    /** scanStorage over the Storage tab's rules (storage-rules.test-utils.ts). */
    scan(): { totalBytes: number; categories: Array<{ id: string; bytes: number; keys: Array<{ key: string; bytes: number }> }> };
  };
}

/** A fresh copy of the modules, imported after the platform is installed. */
export type LoadContract = () => Promise<ContractModules>;

const NOW = 1_700_000_000_000;

function dataset(): Dataset {
  return {
    id: 'd1',
    name: 'One',
    headers: ['name', 'lat', 'lng'],
    cols: [
      ['A', 'B'],
      ['1.5', '2.5'],
      ['3.5', '4.5'],
    ],
    roles: { lat: 1, lng: 2, coord: null, name: 0 },
    createdAt: 10,
    modifiedAt: 20,
    link: { playerId: 'tracker:player-a', playerName: 'player-a', syncedAt: 30, hidden: ['1.50000,3.50000'] },
    sheet: { url: 'https://docs.google.com/spreadsheets/d/abcdef/edit#gid=1', readAt: 40, hidden: ['k'], base: { headers: ['name'], rows: { k: ['A'] } } },
  };
}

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

export function storageContract(load: LoadContract): void {
  let platform: Platform;
  const on = async (backend: Backend) => {
    platform = installPlatform(backend);
    return load();
  };

  describe('the stored formats', () => {
    afterEach(() => clearPlatform());

    it('kv: IndexedDB "tpg-kv" v1, one object store "kv", out-of-line keys, no indexes, values as given', async () => {
      const m = await on('idb');
      expect(await m.kv.kvSet('tpg_x', { a: 1, f: Float64Array.of(1.5) })).toBe(true);
      expect((await platform.factory?.databases())?.map((d) => [d.name, d.version])).toEqual([['tpg-kv', 1]]);
      const { shape, records } = await idbStore(platform, 'tpg-kv', 'kv');
      expect(shape).toEqual({ version: 1, stores: ['kv'], keyPath: null, autoIncrement: false, indexes: [] });
      expect(records).toEqual([['tpg_x', { a: 1, f: Float64Array.of(1.5) }]]);
      expect(platform.storage?.length).toBe(0);
    });

    it('kv: without IndexedDB, localStorage under the same key, as JSON', async () => {
      const m = await on('local');
      expect(await m.kv.kvSet('tpg_x', { a: 1, f: Float64Array.of(1.5) })).toBe(true);
      expect(platform.storage?.getItem('tpg_x')).toBe('{"a":1,"f":{"0":1.5}}');
    });

    it('kv: a prefix scan ends at prefix + U+FFFF in IndexedDB, and is startsWith in localStorage', async () => {
      for (const backend of ['idb', 'local'] as const) {
        const m = await on(backend);
        for (const k of ['p:', 'p:a', 'p:\uFFFF', 'p:\uFFFFz', 'q']) await m.kv.kvSet(k, 1);
        const got = [...(await m.kv.kvGetAll('p:')).keys()].sort();
        expect(got, backend).toEqual(backend === 'idb' ? ['p:', 'p:a', 'p:\uFFFF'] : ['p:', 'p:a', 'p:\uFFFF', 'p:\uFFFFz']);
        clearPlatform();
      }
    });

    it('datasets: the index in localStorage "tpg_datasets_index", the content in kv "tpg_dataset:<id>"', async () => {
      const m = await on('idb');
      expect(m.store.DATASET_INDEX_KEY).toBe('tpg_datasets_index');
      expect(m.sources.EDITOR_FILES_KEY).toBe('tpg_datasets_index');
      expect(await m.store.saveDataset(dataset(), 2, { lat: [1.5, 2.5], lng: [3.5, 4.5] })).toBe(true);
      expect(platform.storage?.getItem('tpg_datasets_index')).toBe(
        '[{"id":"d1","name":"One","rows":2,"placed":2,"columns":3,"createdAt":10,"modifiedAt":20,"link":{"playerName":"player-a","syncedAt":30},"sheet":{"readAt":40}}]',
      );
      const { records } = await idbStore(platform, 'tpg-kv', 'kv');
      expect(records.map(([k]) => k)).toEqual(['tpg_dataset:d1']);
      const stored = records[0][1] as Record<string, unknown>;
      expect(Object.keys(stored)).toEqual(['v', 'id', 'name', 'headers', 'roles', 'rows', 'cols', 'lat', 'lng', 'link', 'sheet', 'createdAt', 'modifiedAt']);
      expect(stored).toEqual({
        v: 1,
        id: 'd1',
        name: 'One',
        headers: ['name', 'lat', 'lng'],
        roles: { lat: 1, lng: 2, coord: null, name: 0 },
        rows: 2,
        cols: ['A\u001fB', '1.5\u001f2.5', '3.5\u001f4.5'],
        lat: Float64Array.of(1.5, 2.5),
        lng: Float64Array.of(3.5, 4.5),
        link: { playerId: 'tracker:player-a', playerName: 'player-a', syncedAt: 30, hidden: ['1.50000,3.50000'] },
        sheet: { url: 'https://docs.google.com/spreadsheets/d/abcdef/edit#gid=1', readAt: 40, hidden: ['k'], base: { headers: ['name'], rows: { k: ['A'] } } },
        createdAt: 10,
        modifiedAt: 20,
      });
    });

    it('datasets: without positions, link or sheet the keys are there, holding undefined', async () => {
      const m = await on('idb');
      const { link: _link, sheet: _sheet, ...plain } = dataset();
      await m.store.saveDataset(plain, 2);
      const stored = (await idbStore(platform, 'tpg-kv', 'kv')).records[0][1] as Record<string, unknown>;
      expect(Object.keys(stored)).toEqual(['v', 'id', 'name', 'headers', 'roles', 'rows', 'cols', 'lat', 'lng', 'link', 'sheet', 'createdAt', 'modifiedAt']);
      expect([stored.lat, stored.lng, stored.link, stored.sheet]).toEqual([undefined, undefined, undefined, undefined]);
      expect(platform.storage?.getItem('tpg_datasets_index')).toBe('[{"id":"d1","name":"One","rows":2,"placed":2,"columns":3,"createdAt":10,"modifiedAt":20}]');
    });

    it('datasets: in the localStorage fallback the typed arrays turn into objects, and loading drops them', async () => {
      const m = await on('local');
      await m.store.saveDataset(dataset(), 2, { lat: [1.5, 2.5], lng: [3.5, 4.5] });
      expect(platform.storage?.getItem('tpg_dataset:d1')).toBe(
        '{"v":1,"id":"d1","name":"One","headers":["name","lat","lng"],"roles":{"lat":1,"lng":2,"coord":null,"name":0},"rows":2,"cols":["A\\u001fB","1.5\\u001f2.5","3.5\\u001f4.5"],"lat":{"0":1.5,"1":2.5},"lng":{"0":3.5,"1":4.5},"link":{"playerId":"tracker:player-a","playerName":"player-a","syncedAt":30,"hidden":["1.50000,3.50000"]},"sheet":{"url":"https://docs.google.com/spreadsheets/d/abcdef/edit#gid=1","readAt":40,"hidden":["k"],"base":{"headers":["name"],"rows":{"k":["A"]}}},"createdAt":10,"modifiedAt":20}',
      );
      const loaded = await m.store.loadDataset('d1');
      expect(loaded && 'lat' in loaded).toBe(false);
    });

    it('datasets: an id is 8 base-36 digits of Math.random and the last 4 of Date.now in base 36', async () => {
      const m = await on('memory');
      const random = vi.spyOn(Math, 'random').mockReturnValue(0.123456789);
      const now = vi.spyOn(Date, 'now').mockReturnValue(NOW);
      try {
        expect(m.store.newDatasetId()).toBe('4fzzzxjy3v28');
      } finally {
        random.mockRestore();
        now.mockRestore();
      }
    });

    it('legacy: reads "tpg_editor_files", records copies in "tpg_datasets_legacy" and the text length in "tpg_datasets_legacy_seen"', async () => {
      const raw = JSON.stringify([{ id: 'old-1', name: 'Old', points: [{ lat: 1, lng: 2 }], modifiedAt: 5 }]);
      platform = installPlatform('idb');
      platform.storage?.setItem('tpg_editor_files', raw);
      const m = await load();
      expect(m.legacy.LEGACY_FILES_KEY).toBe('tpg_editor_files');
      const random = vi.spyOn(Math, 'random').mockReturnValue(0.123456789);
      const now = vi.spyOn(Date, 'now').mockReturnValue(NOW);
      try {
        expect(await m.legacy.migrateLegacyFiles()).toEqual({ files: 1, points: 1 });
      } finally {
        random.mockRestore();
        now.mockRestore();
      }
      expect(platform.storage?.getItem('tpg_datasets_legacy')).toBe(
        '{"old-1":{"datasetId":"4fzzzxjy3v28","modifiedAt":5,"points":1,"copiedAt":1700000000000}}',
      );
      expect(platform.storage?.getItem('tpg_datasets_legacy_seen')).toBe(String(raw.length));
      expect(platform.storage?.getItem('tpg_editor_files')).toBe(raw);
      expect((await idbStore(platform, 'tpg-kv', 'kv')).records.map(([k]) => k)).toEqual(['tpg_dataset:4fzzzxjy3v28']);
    });

    it('recents: "tpg_recent_datasets", newest first, at most 6', async () => {
      const m = await on('local');
      const now = vi.spyOn(Date, 'now').mockReturnValue(NOW);
      try {
        for (let i = 0; i < 8; i++) m.sources.pushDatasetRecent({ kind: 'file', id: `f${i}`, name: `F${i}` });
        m.sources.pushDatasetRecent({ kind: 'player', id: 'f3', name: 'player f3' });
        m.sources.pushDatasetRecent({ kind: 'file', id: 'f5', name: 'F5 again' });
      } finally {
        now.mockRestore();
      }
      expect(platform.storage?.getItem('tpg_recent_datasets')).toBe(
        '[{"kind":"file","id":"f5","name":"F5 again","ts":1700000000000},{"kind":"player","id":"f3","name":"player f3","ts":1700000000000},{"kind":"file","id":"f7","name":"F7","ts":1700000000000},{"kind":"file","id":"f6","name":"F6","ts":1700000000000},{"kind":"file","id":"f4","name":"F4","ts":1700000000000},{"kind":"file","id":"f3","name":"F3","ts":1700000000000}]',
      );
    });

    it('uploads: "tpg_csv_<key>" holds {content, filename, savedAt}', async () => {
      const m = await on('local');
      const now = vi.spyOn(Date, 'now').mockReturnValue(NOW);
      const log = vi.spyOn(console, 'log').mockImplementation(() => {});
      try {
        expect(m.csv.saveToStorage('upload', 'a,b\n1,2', 'f.csv')).toBe(true);
        expect(m.csv.saveToStorage('bare', 'x')).toBe(true);
      } finally {
        now.mockRestore();
        log.mockRestore();
      }
      expect(platform.storage?.getItem('tpg_csv_upload')).toBe('{"content":"a,b\\n1,2","filename":"f.csv","savedAt":1700000000000}');
      expect(platform.storage?.getItem('tpg_csv_bare')).toBe('{"content":"x","filename":null,"savedAt":1700000000000}');
    });

    it('inventory: a key counts (key + value) × 2 bytes, against a 5 MB quota', async () => {
      const m = await on('local');
      expect(m.inventory.APPROX_QUOTA_BYTES).toBe(5_242_880);
      platform.storage?.setItem('tpg_settings', 'abc');
      platform.storage?.setItem('tpg_wc_player_overrides', '{}');
      const report = m.inventory.scan();
      expect(report.totalBytes).toBe((12 + 3 + 23 + 2) * 2);
      expect(report.categories.map((c) => [c.id, c.bytes, c.keys.map((k) => k.key)])).toEqual([
        ['worldcup', 50, ['tpg_wc_player_overrides']],
        ['settings', 30, ['tpg_settings']],
      ]);
    });
  });
}
