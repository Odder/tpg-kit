/**
 * Bringing the old CSV editor's files (localStorage `tpg_editor_files`) over
 * to datasets — without ever touching the originals, which other pages still
 * read until they move over too.
 *
 * Every copied file is recorded (old id → dataset id + the old file's
 * modifiedAt at copy time), so:
 *  - files made in the old editor later still come over,
 *  - a copy you deleted on purpose isn't resurrected on the next visit,
 *  - edits made in the old editor after the copy are spotted and offered.
 *
 * localStorage is per site: files saved on another address (another port,
 * tpg.odder.dev) can't be read here, so the old editor's raw JSON can also be
 * pasted or dropped in (`parseLegacyBundle`).
 */
import type { Point } from '@tpg-kit/geo';
import { datasetFromPoints, loadIndex, saveDataset } from './store';
import type { Dataset, DatasetMeta } from '@tpg-kit/import';

export const LEGACY_FILES_KEY = 'tpg_editor_files';
const COPIES_KEY = 'tpg_datasets_legacy';

export interface LegacyFile {
  id: string;
  name: string;
  points: Point[];
  createdAt?: number;
  modifiedAt?: number;
}

interface CopyRecord {
  datasetId: string;
  /** The old file's modifiedAt when it was copied. */
  modifiedAt: number;
  points: number;
  copiedAt: number;
}

export type LegacyState = 'new' | 'copied' | 'changed' | 'copy-deleted';

export interface LegacyStatus {
  file: LegacyFile;
  state: LegacyState;
  datasetId?: string;
  /** Rows in the copy right now (it may have been edited since). */
  copyRows?: number;
}

function isLegacyFile(v: unknown): v is LegacyFile {
  const f = v as LegacyFile;
  return !!f && typeof f.id === 'string' && typeof f.name === 'string' && Array.isArray(f.points);
}

export function loadLegacyFiles(): LegacyFile[] {
  try {
    const raw = localStorage.getItem(LEGACY_FILES_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.filter(isLegacyFile) : [];
  } catch {
    return [];
  }
}

/** The old editor's storage JSON, pasted or dropped from another site. Null when the text isn't that. */
export function parseLegacyBundle(text: string): LegacyFile[] | null {
  const t = text.trim();
  if (!t.startsWith('[') && !t.startsWith('"[')) return null;
  try {
    let parsed: unknown = JSON.parse(t);
    // `copy(localStorage.tpg_editor_files)` copies the string itself; a JSON-quoted string is fine too
    if (typeof parsed === 'string') parsed = JSON.parse(parsed);
    if (!Array.isArray(parsed) || parsed.length === 0 || !parsed.every(isLegacyFile)) return null;
    return parsed;
  } catch {
    return null;
  }
}

function loadCopies(): Record<string, CopyRecord> {
  try {
    const raw = localStorage.getItem(COPIES_KEY);
    if (raw) return JSON.parse(raw) as Record<string, CopyRecord>;
  } catch {}
  return {};
}

function saveCopies(copies: Record<string, CopyRecord>): void {
  try {
    localStorage.setItem(COPIES_KEY, JSON.stringify(copies));
  } catch {}
}

export function recordCopy(file: LegacyFile, datasetId: string): void {
  const copies = loadCopies();
  copies[file.id] = { datasetId, modifiedAt: file.modifiedAt ?? 0, points: file.points.length, copiedAt: Date.now() };
  saveCopies(copies);
}

export function datasetFromLegacy(file: LegacyFile): Dataset {
  const ds = datasetFromPoints(file.name, file.points);
  if (file.createdAt) ds.createdAt = file.createdAt;
  if (file.modifiedAt) ds.modifiedAt = file.modifiedAt;
  return ds;
}

export function legacyStatuses(files: LegacyFile[], index: DatasetMeta[]): LegacyStatus[] {
  const copies = loadCopies();
  const byId = new Map(index.map((m) => [m.id, m]));
  return files.map((file) => {
    const rec = copies[file.id];
    if (!rec) return { file, state: 'new' };
    const meta = byId.get(rec.datasetId);
    if (!meta) return { file, state: 'copy-deleted', datasetId: rec.datasetId };
    const changed = (file.modifiedAt ?? 0) > rec.modifiedAt;
    return { file, state: changed ? 'changed' : 'copied', datasetId: meta.id, copyRows: meta.rows };
  });
}

/** The dataset an old editor file was copied to, if it was. */
export function datasetIdForLegacy(oldId: string): string | undefined {
  return loadCopies()[oldId]?.datasetId;
}

const SEEN_KEY = 'tpg_datasets_legacy_seen';
let migration: Promise<{ files: number; points: number }> | null = null;

/**
 * Copy every old editor file that hasn't been copied yet into a dataset.
 * App-wide and once per page load (one shared promise), so the editor, the
 * dataset pickers and My CSV all see the same datasets however a user arrives.
 * The old files stay where they are.
 */
export function migrateLegacyFiles(): Promise<{ files: number; points: number }> {
  migration ??= (async () => {
    let raw: string | null = null;
    try {
      raw = localStorage.getItem(LEGACY_FILES_KEY);
    } catch {}
    if (!raw) return { files: 0, points: 0 };
    // Nothing writes the old key any more — skip the parse once it's been handled.
    const sig = String(raw.length);
    try {
      if (localStorage.getItem(SEEN_KEY) === sig) return { files: 0, points: 0 };
    } catch {}
    const fresh = legacyStatuses(loadLegacyFiles(), loadIndex()).filter((s) => s.state === 'new');
    let files = 0;
    let points = 0;
    let failed = false;
    for (const { file } of fresh) {
      const ds = datasetFromLegacy(file);
      if (await saveDataset(ds, file.points.length)) {
        recordCopy(file, ds.id);
        files++;
        points += file.points.length;
      } else {
        failed = true;
      }
    }
    if (!failed) {
      try {
        localStorage.setItem(SEEN_KEY, sig);
      } catch {}
    }
    return { files, points };
  })();
  return migration;
}
