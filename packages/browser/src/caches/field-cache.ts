// IndexedDB cache for the public leaderboard's coverage simulation
// (`computeFieldStrength`). The sim fetches player sheets and does ~40k×N
// distance work, so re-running it on every page load / tab switch makes the
// board feel slow. We cache the last result per board (slug) and, on the next
// visit, show it instantly while a fresh run happens in the background — and
// skip the fresh run entirely if the cache is recent AND the board hasn't been
// republished (see COOLDOWN_MS + generatedAt).
//
// The stored value is a FieldStrength, which contains Float64Arrays and Maps —
// all natively handled by IndexedDB's structured clone, so we store it verbatim
// (no manual (de)serialization).

import type { FieldStrength } from '@tpg-kit/board';

const DB_NAME = 'tpg-leaderboard';
const STORE = 'field-cache';
const DB_VERSION = 1;

/** Don't re-run the sim if a same-version cache is younger than this. */
export const COOLDOWN_MS = 10 * 60 * 1000; // 10 minutes

export interface CachedField {
  /** Board slug — the primary key. */
  slug: string;
  /** The snapshot's `generatedAt` when this was computed (republish → mismatch → recompute). */
  generatedAt: number;
  /** Epoch ms the sim finished (drives the cooldown). */
  computedAt: number;
  fs: FieldStrength;
}

let dbPromise: Promise<IDBDatabase | null> | null = null;

function openDb(): Promise<IDBDatabase | null> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve) => {
    try {
      if (typeof indexedDB === 'undefined') return resolve(null);
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE, { keyPath: 'slug' });
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
  return dbPromise;
}

/** The cached simulation for a board, or null if none / IndexedDB unavailable. */
export async function readField(slug: string): Promise<CachedField | null> {
  const db = await openDb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE, 'readonly');
      const req = tx.objectStore(STORE).get(slug);
      req.onsuccess = () => resolve((req.result as CachedField) ?? null);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

/** Persist a freshly computed simulation for a board (best-effort). */
export async function writeField(rec: CachedField): Promise<void> {
  const db = await openDb();
  if (!db) return;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE, 'readwrite');
      tx.objectStore(STORE).put(rec);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    } catch {
      resolve();
    }
  });
}
