// Local persistence for the tracker dataset. Everything lives in the browser's
// IndexedDB — the index can be tens of MB, well past localStorage's limit, and
// nothing is ever sent to a server. Three keys in one object store: the player
// index, the alias map, and the import metadata.

import type { AliasMap, ImportMeta, PlayerIndex } from '@tpg-kit/tracker';

const DB_NAME = 'tpg-tracker';
const STORE = 'kv';
const KEY_INDEX = 'index';
const KEY_ALIASES = 'aliases';
const KEY_META = 'meta';

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function get<T>(key: string): Promise<T | null> {
  const db = await openDb();
  try {
    return await new Promise<T | null>((resolve, reject) => {
      const req = db.transaction(STORE, 'readonly').objectStore(STORE).get(key);
      req.onsuccess = () => resolve((req.result as T) ?? null);
      req.onerror = () => reject(req.error);
    });
  } finally {
    db.close();
  }
}

async function put(key: string, value: unknown): Promise<void> {
  const db = await openDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE, 'readwrite');
      tx.objectStore(STORE).put(value, key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

async function del(...keys: string[]): Promise<void> {
  const db = await openDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE, 'readwrite');
      const os = tx.objectStore(STORE);
      for (const k of keys) os.delete(k);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

export const loadIndex = () => get<PlayerIndex>(KEY_INDEX);
export const saveIndex = (index: PlayerIndex) => put(KEY_INDEX, index);

export const loadAliases = async (): Promise<AliasMap> => (await get<AliasMap>(KEY_ALIASES)) ?? {};
export const saveAliases = (aliases: AliasMap) => put(KEY_ALIASES, aliases);

export const loadMeta = () => get<ImportMeta>(KEY_META);
export const saveMeta = (meta: ImportMeta) => put(KEY_META, meta);

export const clearAll = () => del(KEY_INDEX, KEY_META); // aliases are kept on purpose
export const clearEverything = () => del(KEY_INDEX, KEY_META, KEY_ALIASES);
