/**
 * Dataset persistence: content in IndexedDB (via the fail-soft kv layer), a
 * small index in localStorage so pickers can list datasets synchronously.
 *
 * Each column is stored as ONE string joined with CELL_SEP — structured-clone
 * cost for 200k rows × 6 columns drops from ~355 ms (string arrays) to ~23 ms.
 */
import { kvGet, kvRemove, kvSet, requestPersistence } from '../storage/kv';
import { tableFromPoints } from '@tpg-kit/import';
import { CELL_SEP } from '@tpg-kit/import';
import type { Dataset, DatasetMeta, PlayerLink, Roles, SheetSource } from '@tpg-kit/import';
import type { Point } from '@tpg-kit/geo';
import { CHUNKY_ROWS, yieldToMain } from '@tpg-kit/import';

export const DATASET_INDEX_KEY = 'tpg_datasets_index';
const CONTENT_PREFIX = 'tpg_dataset:';

interface StoredDataset {
  v: 1;
  id: string;
  name: string;
  headers: string[];
  roles: Roles;
  rows: number;
  cols: string[];
  /** Derived positions, so opening a big dataset never re-parses its cells. */
  lat?: Float64Array;
  lng?: Float64Array;
  link?: PlayerLink;
  sheet?: SheetSource;
  createdAt: number;
  modifiedAt: number;
}

export function newDatasetId(): string {
  return Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
}

export function loadIndex(): DatasetMeta[] {
  try {
    const raw = localStorage.getItem(DATASET_INDEX_KEY);
    if (raw) return JSON.parse(raw) as DatasetMeta[];
  } catch {}
  return [];
}

function saveIndex(list: DatasetMeta[]): boolean {
  try {
    localStorage.setItem(DATASET_INDEX_KEY, JSON.stringify(list));
    return true;
  } catch {
    return false;
  }
}

export function metaOf(ds: Dataset, placed: number): DatasetMeta {
  return {
    id: ds.id,
    name: ds.name,
    rows: ds.cols[0]?.length ?? 0,
    placed,
    columns: ds.headers.length,
    createdAt: ds.createdAt,
    modifiedAt: ds.modifiedAt,
    ...(ds.link ? { link: { playerName: ds.link.playerName, syncedAt: ds.link.syncedAt } } : {}),
    ...(ds.sheet ? { sheet: { readAt: ds.sheet.readAt } } : {}),
  };
}

/** Insert or replace one entry in the index (newest edits first). */
export function upsertMeta(meta: DatasetMeta): DatasetMeta[] {
  const list = [meta, ...loadIndex().filter((m) => m.id !== meta.id)];
  saveIndex(list);
  return list;
}

export function removeMeta(id: string): DatasetMeta[] {
  const list = loadIndex().filter((m) => m.id !== id);
  saveIndex(list);
  return list;
}

export async function saveDataset(ds: Dataset, placed: number, positions?: { lat: ArrayLike<number>; lng: ArrayLike<number> }): Promise<boolean> {
  const rows = ds.cols[0]?.length ?? 0;
  // Snapshot synchronously (cheap: pointer copies), then join one column per
  // task on big tables — edits made while this runs can't tear the save.
  const snapshot = ds.cols.map((col) => col.slice());
  const stored: StoredDataset = {
    v: 1,
    id: ds.id,
    name: ds.name,
    headers: [...ds.headers],
    roles: { ...ds.roles },
    rows,
    cols: [],
    lat: positions ? Float64Array.from(positions.lat) : undefined,
    lng: positions ? Float64Array.from(positions.lng) : undefined,
    link: ds.link ? { ...ds.link, hidden: [...ds.link.hidden] } : undefined,
    sheet: ds.sheet ? { ...ds.sheet, hidden: [...(ds.sheet.hidden ?? [])] } : undefined,
    createdAt: ds.createdAt,
    modifiedAt: ds.modifiedAt,
  };
  for (const col of snapshot) {
    if (rows > CHUNKY_ROWS) await yieldToMain();
    stored.cols.push(col.join(CELL_SEP));
  }
  const ok = await kvSet(CONTENT_PREFIX + ds.id, stored);
  if (ok) {
    upsertMeta(metaOf(ds, placed));
    requestPersistence();
  }
  return ok;
}

export async function loadDataset(id: string): Promise<{ ds: Dataset; lat?: Float64Array; lng?: Float64Array } | null> {
  const s = await kvGet<StoredDataset>(CONTENT_PREFIX + id);
  if (!s || s.v !== 1) return null;
  const ds: Dataset = {
    id: s.id,
    name: s.name,
    headers: s.headers,
    roles: s.roles,
    cols: [],
    createdAt: s.createdAt,
    modifiedAt: s.modifiedAt,
    ...(s.link ? { link: s.link } : {}),
    ...(s.sheet ? { sheet: s.sheet } : {}),
  };
  for (const joined of s.cols) {
    if (s.rows > CHUNKY_ROWS) await yieldToMain();
    ds.cols.push(s.rows === 0 ? [] : joined.split(CELL_SEP));
  }
  // positions are only trusted when they match the row count (JSON fallback storage drops typed arrays)
  const ok = (a?: Float64Array) => a instanceof Float64Array && a.length === s.rows;
  return ok(s.lat) && ok(s.lng) ? { ds, lat: s.lat, lng: s.lng } : { ds };
}

export async function deleteDatasetContent(id: string): Promise<void> {
  await kvRemove(CONTENT_PREFIX + id);
}

export function datasetFromPoints(name: string, points: Point[]): Dataset {
  const t = tableFromPoints(points);
  const now = Date.now();
  return { id: newDatasetId(), name, ...t, createdAt: now, modifiedAt: now };
}
