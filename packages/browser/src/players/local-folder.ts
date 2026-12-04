/**
 * Local CSV folder provider.
 *
 * Lets the app read TPG player data from a folder of CSV files on disk instead
 * of the old player API. Each `.csv` file is treated as one player: the filename
 * (without extension) is the display name, and the rows are that player's
 * submissions. Mirrors the player/submission shape the old player API exposes so
 * the rest of the app doesn't care where the data came from.
 *
 * Backed by the File System Access API. The chosen directory handle is
 * persisted in IndexedDB (localStorage can't hold a handle), so the folder is
 * remembered across sessions — though the browser re-prompts for read
 * permission after a reload, which `requestFolderPermission()` handles.
 */

/// <reference path="./file-system-access.d.ts" />
import { createReadable, type Readable } from '@tpg-kit/base';
import type { Point } from '@tpg-kit/geo';
import { parseCSV, type User } from '@tpg-kit/import';

const LOCAL_ID_PREFIX = 'local:';
const DB_NAME = 'tpg-local-folder';
const STORE_NAME = 'handles';
const HANDLE_KEY = 'dir';

export type LocalFolderStatus =
  | 'unsupported' // browser lacks the File System Access API
  | 'disconnected' // no folder chosen yet
  | 'needs-permission' // folder chosen, but read permission not granted (e.g. after reload)
  | 'connected'; // folder chosen and readable

export class LocalFolderError extends Error {
  constructor(
    public code: 'unsupported' | 'no-folder' | 'no-permission',
    message: string,
  ) {
    super(message);
    this.name = 'LocalFolderError';
  }
}

export function isFileSystemAccessSupported(): boolean {
  return typeof window !== 'undefined' && typeof window.showDirectoryPicker === 'function';
}

// =============================================================================
// Reactive state (for the Settings UI)
// =============================================================================

const folderName = createReadable<string | null>(null);
const status = createReadable<LocalFolderStatus>(isFileSystemAccessSupported() ? 'disconnected' : 'unsupported');
const setFolderName = (name: string | null) => folderName.set(name);
const setStatus = (next: LocalFolderStatus) => status.set(next);

/** The chosen folder's name, or null: `get()` reads it, `subscribe(fn)` hears each change. */
export const localFolderName: Readable<string | null> = { get: folderName.get, subscribe: folderName.subscribe };
/** Where the folder stands (the LocalFolderStatus values), as a Readable. */
export const localFolderStatus: Readable<LocalFolderStatus> = { get: status.get, subscribe: status.subscribe };

// =============================================================================
// IndexedDB persistence (FileSystemDirectoryHandle is structured-cloneable)
// =============================================================================

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE_NAME);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function idbGet<T>(key: string): Promise<T | null> {
  const db = await openDb();
  try {
    return await new Promise<T | null>((resolve, reject) => {
      const req = db.transaction(STORE_NAME, 'readonly').objectStore(STORE_NAME).get(key);
      req.onsuccess = () => resolve((req.result as T) ?? null);
      req.onerror = () => reject(req.error);
    });
  } finally {
    db.close();
  }
}

async function idbSet(key: string, value: unknown): Promise<void> {
  const db = await openDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(value, key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

async function idbDelete(key: string): Promise<void> {
  const db = await openDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

// =============================================================================
// Handle + permission management
// =============================================================================

let cachedHandle: FileSystemDirectoryHandle | null = null;

async function getHandle(): Promise<FileSystemDirectoryHandle | null> {
  if (cachedHandle) return cachedHandle;
  cachedHandle = await idbGet<FileSystemDirectoryHandle>(HANDLE_KEY);
  return cachedHandle;
}

async function queryPermission(handle: FileSystemDirectoryHandle): Promise<PermissionState> {
  // Older implementations don't expose the permission methods — assume readable.
  if (!handle.queryPermission) return 'granted';
  return handle.queryPermission({ mode: 'read' });
}

/**
 * Restore the saved folder handle and reflect its permission state. Safe to
 * call on startup — never prompts (querying permission needs no user gesture).
 */
export async function initLocalFolder(): Promise<void> {
  if (!isFileSystemAccessSupported()) {
    setStatus('unsupported');
    return;
  }
  try {
    const handle = await getHandle();
    if (!handle) {
      setStatus('disconnected');
      return;
    }
    setFolderName(handle.name);
    const perm = await queryPermission(handle);
    setStatus(perm === 'granted' ? 'connected' : 'needs-permission');
  } catch (e) {
    console.warn('[LocalFolder] init failed:', e);
    setStatus('disconnected');
  }
}

/**
 * Re-request read permission for the already-chosen folder. Must be called from
 * a user gesture (e.g. a button click). Returns true once readable.
 */
export async function requestFolderPermission(): Promise<boolean> {
  const handle = await getHandle();
  if (!handle) return false;
  let perm = await queryPermission(handle);
  if (perm !== 'granted' && handle.requestPermission) {
    perm = await handle.requestPermission({ mode: 'read' });
  }
  const ok = perm === 'granted';
  if (ok) setFolderName(handle.name);
  setStatus(ok ? 'connected' : 'needs-permission');
  return ok;
}

/**
 * Open the OS folder picker and remember the chosen folder. Must be called from
 * a user gesture. Returns false if the user cancels.
 */
export async function pickFolder(): Promise<boolean> {
  if (!isFileSystemAccessSupported() || !window.showDirectoryPicker) {
    setStatus('unsupported');
    return false;
  }
  try {
    const handle = await window.showDirectoryPicker({ mode: 'read' });
    cachedHandle = handle;
    await idbSet(HANDLE_KEY, handle);
    clearLocalCache();
    setFolderName(handle.name);
    setStatus('connected');
    return true;
  } catch (e) {
    if ((e as DOMException)?.name === 'AbortError') return false;
    throw e;
  }
}

/** Forget the chosen folder. */
export async function disconnectFolder(): Promise<void> {
  cachedHandle = null;
  clearLocalCache();
  await idbDelete(HANDLE_KEY);
  setFolderName(null);
  setStatus(isFileSystemAccessSupported() ? 'disconnected' : 'unsupported');
}

// =============================================================================
// Reading players + points
// =============================================================================

let playerCache: User[] | null = null;
const pointsCache = new Map<string, Point[]>();

export function isLocalId(id: string): boolean {
  return id.startsWith(LOCAL_ID_PREFIX);
}

function fileNameToName(fileName: string): string {
  return fileName.replace(/\.csv$/i, '');
}

/** Display name for a local player id (`local:player-a.csv` → `player-a`). */
export function localIdToName(id: string): string {
  return fileNameToName(id.slice(LOCAL_ID_PREFIX.length));
}

async function getReadableHandle(): Promise<FileSystemDirectoryHandle> {
  const handle = await getHandle();
  if (!handle) throw new LocalFolderError('no-folder', 'No local folder is configured');
  const perm = await queryPermission(handle);
  if (perm !== 'granted') {
    setStatus('needs-permission');
    throw new LocalFolderError('no-permission', 'Permission to read the local folder has not been granted');
  }
  return handle;
}

/** One player per `.csv` file in the folder, sorted by name. */
export async function listLocalPlayers(forceRefresh = false): Promise<User[]> {
  if (!forceRefresh && playerCache) return playerCache;

  const handle = await getReadableHandle();
  const players: User[] = [];
  for await (const entry of handle.values()) {
    if (entry.kind !== 'file') continue;
    if (!entry.name.toLowerCase().endsWith('.csv')) continue;
    const name = fileNameToName(entry.name);
    players.push({
      discord_id: LOCAL_ID_PREFIX + entry.name,
      name,
      username: name,
      pointCount: 0,
    });
  }
  players.sort((a, b) => a.name.localeCompare(b.name));

  playerCache = players;
  setStatus('connected');
  console.log(`LocalFolder: Found ${players.length} player CSV(s)`);
  return players;
}

/** Parse a single player's CSV file into points. */
export async function loadLocalPlayerPoints(id: string): Promise<Point[]> {
  const cached = pointsCache.get(id);
  if (cached) return cached;

  const fileName = id.slice(LOCAL_ID_PREFIX.length);
  const handle = await getReadableHandle();
  const fileHandle = await handle.getFileHandle(fileName);
  const file = await fileHandle.getFile();
  const text = await file.text();
  const points = parseCSV(text);

  pointsCache.set(id, points);
  console.log(`LocalFolder: Loaded ${points.length} points from ${fileName}`);
  return points;
}

export function clearLocalCache(): void {
  playerCache = null;
  pointsCache.clear();
}

// Restore the saved folder on module load (fire-and-forget).
void initLocalFolder();
