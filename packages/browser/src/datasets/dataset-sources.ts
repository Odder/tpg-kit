/**
 * Shared plumbing for components that search/offer datasets: the
 * DataSourcePicker omnibox and the roster smart inputs (DatasetsPlayers, the
 * Analysis Lab).
 *
 * Covers the two bits they all need: the CSV editor's datasets (listed from the
 * small localStorage index, points loaded on demand from IndexedDB) and the
 * global cross-picker recents (`tpg_recent_datasets` — players, community CSVs
 * and datasets; uploads are excluded because their content is persisted
 * per-picker and can't reliably reload elsewhere).
 *
 * Ids saved before the editor moved to datasets (picker selections, recents)
 * are old editor file ids; `resolveEditorFileId` maps them to their copies.
 */
import { datasetIdForLegacy } from './legacy';
import { DATASET_INDEX_KEY, loadIndex } from './store';

/** A dataset from the CSV editor, as pickers list it. */
export interface EditorFile {
  id: string;
  name: string;
  /** Rows with a location. */
  pointCount: number;
  modifiedAt: number;
}

/** Storage key that changes whenever a dataset is saved (for `storage` events). */
export const EDITOR_FILES_KEY = DATASET_INDEX_KEY;

export function loadEditorFiles(): EditorFile[] {
  return loadIndex().map((m) => ({ id: m.id, name: m.name, pointCount: m.placed, modifiedAt: m.modifiedAt }));
}

/** A dataset id, or an old editor file id saved before the move, → the dataset id. */
export function resolveEditorFileId(id: string): string {
  if (loadIndex().some((m) => m.id === id)) return id;
  return datasetIdForLegacy(id) ?? id;
}

/** One entry in the global cross-picker recents list. */
export interface DatasetRecentEntry {
  kind: 'player' | 'community' | 'file';
  id: string;
  name: string;
  ts: number;
}

const RECENTS_KEY = 'tpg_recent_datasets';
const MAX_RECENTS = 6;

export function loadDatasetRecents(): DatasetRecentEntry[] {
  try {
    const raw = localStorage.getItem(RECENTS_KEY);
    if (raw) return JSON.parse(raw);
  } catch {}
  return [];
}

export function pushDatasetRecent(entry: Omit<DatasetRecentEntry, 'ts'>): DatasetRecentEntry[] {
  const next = [{ ...entry, ts: Date.now() }, ...loadDatasetRecents().filter((r) => !(r.kind === entry.kind && r.id === entry.id))].slice(0, MAX_RECENTS);
  try {
    localStorage.setItem(RECENTS_KEY, JSON.stringify(next));
  } catch {}
  return next;
}
