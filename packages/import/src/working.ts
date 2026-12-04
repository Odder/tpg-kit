/**
 * An open dataset: the table plus what the editor needs to work on it fast —
 * stable row ids (map features and undo survive deletes), and each row's
 * position kept in plain arrays so filters, the list and the map never
 * re-parse cells.
 *
 * Rows keep file order, so `ids` stays ascending and id → index is a binary
 * search — until the user drags a row (`moveRow`). From then on lookups go
 * through a map, rebuilt after each structural edit. Reopening renumbers ids
 * in the saved order, so a dataset is back on the fast path next time.
 * Sorting and filtering are views.
 */
import type { Point } from '@tpg-kit/geo';
import { oneLine } from '@tpg-kit/geo';
import { formatDeg } from './coords';
import { positionOf } from './import';
import { cleanCell } from './tokenize';
import type { Dataset, Roles } from './types';

export interface Working {
  ds: Dataset;
  ids: number[];
  lat: number[];
  lng: number[];
  nextId: number;
  /** Set once a row has been moved: ids are no longer ascending. */
  reordered?: boolean;
  /** id → index while `reordered`; dropped by every structural edit. */
  idIndex?: Map<number, number>;
}

/** Which map features changed — ids, not indices. */
export interface Patch {
  add?: number[];
  update?: number[];
  remove?: number[];
}

export function openWorking(ds: Dataset, lat?: ArrayLike<number>, lng?: ArrayLike<number>): Working {
  const n = rowCount(ds);
  const w: Working = {
    ds,
    ids: Array.from({ length: n }, (_, i) => i),
    lat: lat ? Array.from(lat) : new Array<number>(n).fill(NaN),
    lng: lng ? Array.from(lng) : new Array<number>(n).fill(NaN),
    nextId: n,
  };
  if (!lat) rederiveAll(w);
  return w;
}

export function rowCount(ds: Dataset): number {
  return ds.cols[0]?.length ?? 0;
}

export function indexOfId(w: Working, id: number): number {
  if (w.reordered) {
    if (!w.idIndex) w.idIndex = new Map(w.ids.map((v, i) => [v, i]));
    return w.idIndex.get(id) ?? -1;
  }
  let lo = 0,
    hi = w.ids.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const v = w.ids[mid];
    if (v === id) return mid;
    if (v < id) lo = mid + 1;
    else hi = mid - 1;
  }
  return -1;
}

export const isPlaced = (w: Working, r: number) => w.lat[r] === w.lat[r];

export function placedCount(w: Working): number {
  let n = 0;
  for (let r = 0; r < w.lat.length; r++) if (w.lat[r] === w.lat[r]) n++;
  return n;
}

function rederiveRow(w: Working, r: number): void {
  const p = positionOf(w.ds.cols, w.ds.roles, r);
  w.lat[r] = p ? p[0] : NaN;
  w.lng[r] = p ? p[1] : NaN;
}

export function rederiveAll(w: Working): void {
  for (let r = 0; r < w.ids.length; r++) rederiveRow(w, r);
}

const isPositionCol = (roles: Roles, c: number) => c === roles.lat || c === roles.lng || c === roles.coord;

function touch(w: Working) {
  w.ds.modifiedAt = Date.now();
}

/** Rows were added, removed or moved: the id → index map is stale. */
function restructured(w: Working) {
  w.idIndex = undefined;
  touch(w);
}

/** Map patch for a row whose position may have appeared, moved or vanished. */
function positionPatch(had: boolean, has: boolean, id: number, patch: Patch) {
  if (had && has) (patch.update ??= []).push(id);
  else if (!had && has) (patch.add ??= []).push(id);
  else if (had && !has) (patch.remove ??= []).push(id);
}

export interface CellChange {
  id: number;
  c: number;
  value: string;
}

/** Write cells by row id. Returns the previous values (for undo) and the map patch. */
export function setCells(w: Working, changes: CellChange[]): { before: CellChange[]; patch: Patch } {
  const before: CellChange[] = [];
  const patch: Patch = {};
  const moved = new Map<number, boolean>(); // row index → was placed
  for (const ch of changes) {
    const r = indexOfId(w, ch.id);
    if (r === -1 || ch.c >= w.ds.cols.length) continue;
    before.push({ id: ch.id, c: ch.c, value: w.ds.cols[ch.c][r] });
    w.ds.cols[ch.c][r] = cleanCell(ch.value);
    if (isPositionCol(w.ds.roles, ch.c) && !moved.has(r)) moved.set(r, isPlaced(w, r));
  }
  for (const [r, had] of moved) {
    rederiveRow(w, r);
    positionPatch(had, isPlaced(w, r), w.ids[r], patch);
  }
  if (before.length) touch(w);
  // Undo must restore in reverse order when one cell was written twice.
  before.reverse();
  return { before, patch };
}

/** Make sure the dataset has somewhere to write a position; adds columns if needed. */
export function ensurePositionColumns(w: Working): void {
  const { roles } = w.ds;
  if (roles.coord !== null || (roles.lat !== null && roles.lng !== null)) return;
  roles.lat = addColumn(w, 'latitude');
  roles.lng = addColumn(w, 'longitude');
  roles.coord = null;
}

/** Cell writes that put row `id` at a position, in the dataset's own format. */
export function positionChanges(w: Working, id: number, lat: number, lng: number): CellChange[] {
  ensurePositionColumns(w);
  const { roles } = w.ds;
  if (roles.coord !== null) return [{ id, c: roles.coord, value: `${formatDeg(lat)}, ${formatDeg(lng)}` }];
  return [
    { id, c: roles.lat!, value: formatDeg(lat) },
    { id, c: roles.lng!, value: formatDeg(lng) },
  ];
}

export function addColumn(w: Working, header: string, fill = ''): number {
  let name = header;
  let k = 2;
  const taken = new Set(w.ds.headers.map((h) => h.toLowerCase()));
  while (taken.has(name.toLowerCase())) name = `${header} ${k++}`;
  w.ds.headers.push(name);
  w.ds.cols.push(new Array<string>(w.ids.length).fill(fill));
  touch(w);
  return w.ds.headers.length - 1;
}

/** Remove the last column (undo of addColumn). */
export function popColumn(w: Working): void {
  w.ds.headers.pop();
  w.ds.cols.pop();
  touch(w);
}

/** Append empty rows; returns their ids. */
export function appendRows(w: Working, count: number): number[] {
  const ids: number[] = [];
  for (let i = 0; i < count; i++) {
    for (const col of w.ds.cols) col.push('');
    const id = w.nextId++;
    w.ids.push(id);
    w.lat.push(NaN);
    w.lng.push(NaN);
    ids.push(id);
  }
  restructured(w);
  return ids;
}

/** Rows lifted out by a delete, enough to put them back exactly. */
export interface RemovedRows {
  positions: number[];
  ids: number[];
  cells: string[][]; // cells[k][c]
  lat: number[];
  lng: number[];
}

/** Delete rows by id. */
export function deleteRows(w: Working, ids: number[]): { removed: RemovedRows; patch: Patch } {
  const idx = ids
    .map((id) => indexOfId(w, id))
    .filter((r) => r !== -1)
    .sort((a, b) => a - b);
  const removed: RemovedRows = { positions: [], ids: [], cells: [], lat: [], lng: [] };
  const patch: Patch = { remove: [] };
  if (idx.length === 0) return { removed, patch };
  const drop = new Set(idx);
  for (const r of idx) {
    removed.positions.push(r);
    removed.ids.push(w.ids[r]);
    removed.cells.push(w.ds.cols.map((col) => col[r]));
    removed.lat.push(w.lat[r]);
    removed.lng.push(w.lng[r]);
    if (isPlaced(w, r)) patch.remove!.push(w.ids[r]);
  }
  const keep = <T>(arr: T[]) => {
    let j = 0;
    for (let i = 0; i < arr.length; i++) if (!drop.has(i)) arr[j++] = arr[i];
    arr.length = j;
  };
  if (idx.length === 1) {
    const r = idx[0];
    for (const col of w.ds.cols) col.splice(r, 1);
    w.ids.splice(r, 1);
    w.lat.splice(r, 1);
    w.lng.splice(r, 1);
  } else {
    for (const col of w.ds.cols) keep(col);
    keep(w.ids);
    keep(w.lat);
    keep(w.lng);
  }
  restructured(w);
  return { removed, patch };
}

/** Put deleted rows back where they were (undo of deleteRows). */
export function restoreRows(w: Working, removed: RemovedRows): Patch {
  const patch: Patch = { add: [] };
  const k = removed.positions.length;
  removed.lat.forEach((la, j) => la === la && patch.add!.push(removed.ids[j]));
  // positions are ascending indices in the pre-delete table
  if (k <= 16) {
    removed.positions.forEach((pos, j) => {
      w.ds.cols.forEach((col, c) => col.splice(pos, 0, removed.cells[j][c] ?? ''));
      w.ids.splice(pos, 0, removed.ids[j]);
      w.lat.splice(pos, 0, removed.lat[j]);
      w.lng.splice(pos, 0, removed.lng[j]);
    });
  } else {
    // bulk: one merge pass instead of k splices over a big table
    const total = w.ids.length + k;
    const merge = <T>(cur: T[], inserted: (j: number) => T): T[] => {
      const out = new Array<T>(total);
      for (let p = 0, i = 0, j = 0; p < total; p++) {
        out[p] = j < k && removed.positions[j] === p ? inserted(j++) : cur[i++];
      }
      return out;
    };
    w.ds.cols = w.ds.cols.map((col, c) => merge(col, (j) => removed.cells[j][c] ?? ''));
    w.ids = merge(w.ids, (j) => removed.ids[j]);
    w.lat = merge(w.lat, (j) => removed.lat[j]);
    w.lng = merge(w.lng, (j) => removed.lng[j]);
  }
  restructured(w);
  return patch;
}

/**
 * Move one row so it ends up at index `to`. Ids travel with their rows, so the
 * map, the selection and older undo entries keep pointing at the same point.
 * Returns where the row was (what undo moves it back to), or -1.
 */
export function moveRow(w: Working, id: number, to: number): number {
  const from = indexOfId(w, id);
  to = Math.max(0, Math.min(w.ids.length - 1, to));
  if (from === -1 || from === to) return from;
  const move = <T>(arr: T[]) => arr.splice(to, 0, arr.splice(from, 1)[0]);
  for (const col of w.ds.cols) move(col);
  move(w.ids);
  move(w.lat);
  move(w.lng);
  w.reordered = true;
  restructured(w);
  return from;
}

export function setRoles(w: Working, roles: Roles): void {
  w.ds.roles = { ...roles };
  rederiveAll(w);
  touch(w);
}

// ── reading ──────────────────────────────────────────────────────────

export function nameAt(w: Working, r: number): string {
  const c = w.ds.roles.name;
  // A name is one line (see oneLine). The cell keeps what came in, so export
  // still writes the file back unchanged; every reader gets it on one line.
  return c === null ? '' : oneLine(w.ds.cols[c][r] ?? '');
}

/** Columns that aren't position or name — shown as fields, exported as metadata. */
export function fieldColumns(w: Working): number[] {
  const { roles } = w.ds;
  return w.ds.headers.map((_, c) => c).filter((c) => c !== roles.name && !isPositionCol(roles, c));
}

export function pointAt(w: Working, r: number): Point {
  const metadata: Record<string, string> = {};
  for (const c of fieldColumns(w)) {
    const v = w.ds.cols[c][r];
    if (v) metadata[w.ds.headers[c]] = v;
  }
  return {
    lat: w.lat[r],
    lng: w.lng[r],
    description: nameAt(w, r) || undefined,
    metadata: Object.keys(metadata).length ? metadata : undefined,
  };
}

/** Every placed row as a Point — what the rest of the app consumes. */
export function toPoints(w: Working): Point[] {
  const out: Point[] = [];
  for (let r = 0; r < w.ids.length; r++) if (isPlaced(w, r)) out.push(pointAt(w, r));
  return out;
}

/** Row indices sharing a spot (within ~1 m) with an earlier row, and all members of such groups. */
export function duplicates(w: Working): { extras: number[]; members: Set<number> } {
  const first = new Map<number, number>();
  const extras: number[] = [];
  const members = new Set<number>();
  for (let r = 0; r < w.ids.length; r++) {
    const la = w.lat[r];
    if (la !== la) continue;
    const key = (Math.round(la * 1e5) + 9_000_000) * 36_000_001 + (Math.round(w.lng[r] * 1e5) + 18_000_000);
    const f = first.get(key);
    if (f === undefined) first.set(key, r);
    else {
      extras.push(r);
      members.add(r);
      members.add(f);
    }
  }
  return { extras, members };
}
