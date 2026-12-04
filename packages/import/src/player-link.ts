/**
 * Tracker-linked datasets: a player's tracker submissions are the base, the
 * user's own rows sit on top, and the same spot is one row.
 *
 * A sync reconciles the table in place — it never removes a row:
 *  - a tracker spot within MERGE_METERS of one of your rows marks that row
 *    (your name and columns stay);
 *  - a tracker spot with no row nearby is added as a row;
 *  - a row whose spot left the tracker just loses its marker;
 *  - spots you deleted (`link.hidden`) are never added back.
 *
 * Two plain columns carry it, so export / My CSV see the merge as ordinary data:
 * `tracker` (the spot's key) and `tracker rounds` (where it was used).
 */
import type { Point } from '@tpg-kit/geo';
import { formatOccurrence, type PointOccurrence } from './game-registry';
import { KEY_HEADER, ROUNDS_HEADER, ROUNDS_SEPARATOR, spotKey } from './tracker-rounds';
import type { Roles } from './types';
import { addColumn, appendRows, deleteRows, popColumn, positionChanges, setCells, type CellChange, type Patch, type Working } from './working';

export { KEY_HEADER, ROUNDS_HEADER };
/** Two points this close are the same photo spot (GPS-level agreement, not "nearby"). */
export const MERGE_METERS = 2;

const M_PER_DEG = 111_320;
const CELL_DEG = MERGE_METERS / M_PER_DEG;

export interface Spot {
  key: string;
  lat: number;
  lng: number;
  rounds: string;
}

function metersBetween(aLat: number, aLng: number, bLat: number, bLng: number): number {
  const x = (bLng - aLng) * Math.cos(((aLat + bLat) / 2) * (Math.PI / 180));
  const y = bLat - aLat;
  return Math.sqrt(x * x + y * y) * M_PER_DEG;
}

/** A coarse grid for "anything within MERGE_METERS" lookups. */
class Grid<T> {
  private cells = new Map<string, T[]>();
  private key(lat: number, lng: number) {
    return `${Math.floor(lat / CELL_DEG)}:${Math.floor(lng / CELL_DEG)}`;
  }
  add(lat: number, lng: number, item: T) {
    const k = this.key(lat, lng);
    const list = this.cells.get(k);
    if (list) list.push(item);
    else this.cells.set(k, [item]);
  }
  remove(lat: number, lng: number, item: T) {
    const list = this.cells.get(this.key(lat, lng));
    const i = list?.indexOf(item) ?? -1;
    if (list && i !== -1) list.splice(i, 1);
  }
  near(lat: number, lng: number): T[] {
    const cy = Math.floor(lat / CELL_DEG);
    const cx = Math.floor(lng / CELL_DEG);
    // longitude cells shrink toward the poles
    const span = Math.min(40, Math.ceil(1 / Math.max(Math.cos(lat * (Math.PI / 180)), 0.025)));
    const out: T[] = [];
    for (let y = cy - 1; y <= cy + 1; y++) {
      for (let x = cx - span; x <= cx + span; x++) {
        const list = this.cells.get(`${y}:${x}`);
        if (list) out.push(...list);
      }
    }
    return out;
  }
}

interface MergedSpot {
  lat: number;
  lng: number;
  /** Every use there, once per server + round. */
  occurrences: PointOccurrence[];
  seen: Set<string>;
}

/** Tracker points → spots. Points within MERGE_METERS of each other are one spot. */
function mergeSpots(points: Point[]): MergedSpot[] {
  const grid = new Grid<MergedSpot>();
  const spots: MergedSpot[] = [];
  for (const p of points) {
    if (!Number.isFinite(p.lat) || !Number.isFinite(p.lng)) continue;
    let spot = grid.near(p.lat, p.lng).find((s) => metersBetween(s.lat, s.lng, p.lat, p.lng) <= MERGE_METERS);
    if (!spot) {
      spot = { lat: p.lat, lng: p.lng, occurrences: [], seen: new Set() };
      spots.push(spot);
      grid.add(p.lat, p.lng, spot);
    }
    for (const o of p.occurrences ?? []) {
      const id = `${o.type === 'tracker' ? (o.server ?? '') : ''}\u0000${formatOccurrence(o)}`;
      if (spot.seen.has(id)) continue;
      spot.seen.add(id);
      spot.occurrences.push(o);
    }
  }
  return spots;
}

export function spotsFrom(points: Point[]): Spot[] {
  return mergeSpots(points).map((s) => {
    // the cell is text: a round played on two servers reads once
    const rounds: string[] = [];
    for (const o of s.occurrences) {
      const r = formatOccurrence(o);
      if (!rounds.includes(r)) rounds.push(r);
    }
    return { key: spotKey(s.lat, s.lng), lat: s.lat, lng: s.lng, rounds: rounds.join(ROUNDS_SEPARATOR) };
  });
}

/** Spot key → the tracker's rounds there, servers and all (the rounds cell is written from these). */
export function spotOccurrences(points: Point[]): Map<string, PointOccurrence[]> {
  return new Map(mergeSpots(points).map((s) => [spotKey(s.lat, s.lng), s.occurrences]));
}

export interface SyncOutcome {
  /** Your rows that are tracker spots after this sync (not counting added ones). */
  yoursInTracker: number;
  /** Of those, matched for the first time by this sync. */
  newlyMatched: number;
  /** Tracker spots added as new rows. */
  added: number;
  /** Rows whose spot left the tracker (marker cleared, row kept). */
  released: number;
  /** Anything in the table changed. */
  changed: boolean;
  patch: Patch;
  /** Puts the table back exactly as it was before this sync (redraw the map afterwards). */
  undo: () => void;
}

function findColumn(w: Working, header: string): number {
  const h = header.toLowerCase();
  return w.ds.headers.findIndex((x) => x.toLowerCase() === h);
}

/** Reconcile the table with the player's current tracker points. */
export function syncWithTracker(w: Working, trackerPoints: Point[], hidden: ReadonlySet<string>): SyncOutcome {
  const headerCount = w.ds.headers.length;
  const rolesBefore: Roles = { ...w.ds.roles };
  const spots = spotsFrom(trackerPoints);
  const byKey = new Map(spots.map((s) => [s.key, s]));

  let keyCol = findColumn(w, KEY_HEADER);
  let roundsCol = findColumn(w, ROUNDS_HEADER);
  if (spots.length) {
    if (keyCol === -1) keyCol = addColumn(w, KEY_HEADER);
    if (roundsCol === -1) roundsCol = addColumn(w, ROUNDS_HEADER);
  }
  const cell = (c: number, r: number) => (c === -1 ? '' : w.ds.cols[c][r]);

  // Every change pushed below differs from the current cell.
  const changes: CellChange[] = [];
  const claimed = new Set<string>();
  let released = 0;
  const unkeyed = new Grid<number>(); // row indices free to match

  // 1. Rows already marked: keep (refreshing their rounds), or release.
  for (let r = 0; r < w.ids.length; r++) {
    const key = cell(keyCol, r);
    const spot = key ? byKey.get(key) : undefined;
    if (spot && !claimed.has(key)) {
      claimed.add(key);
      if (cell(roundsCol, r) !== spot.rounds) changes.push({ id: w.ids[r], c: roundsCol, value: spot.rounds });
      continue;
    }
    if (key) {
      changes.push({ id: w.ids[r], c: keyCol, value: '' });
      if (cell(roundsCol, r)) changes.push({ id: w.ids[r], c: roundsCol, value: '' });
      released++;
    }
    if (w.lat[r] === w.lat[r]) unkeyed.add(w.lat[r], w.lng[r], r);
  }

  // 2. Spots near one of your unmarked rows: mark the nearest.
  let newlyMatched = 0;
  const fresh: Spot[] = [];
  for (const spot of spots) {
    if (claimed.has(spot.key) || hidden.has(spot.key)) continue;
    let best = -1;
    let bestM = Infinity;
    for (const r of unkeyed.near(spot.lat, spot.lng)) {
      const m = metersBetween(w.lat[r], w.lng[r], spot.lat, spot.lng);
      if (m <= MERGE_METERS && m < bestM) {
        best = r;
        bestM = m;
      }
    }
    if (best === -1) {
      fresh.push(spot);
      continue;
    }
    unkeyed.remove(w.lat[best], w.lng[best], best);
    claimed.add(spot.key);
    changes.push({ id: w.ids[best], c: keyCol, value: spot.key });
    if (cell(roundsCol, best) !== spot.rounds) changes.push({ id: w.ids[best], c: roundsCol, value: spot.rounds });
    newlyMatched++;
  }

  // 3. Spots nobody has yet: new rows.
  const addedIds = fresh.length ? appendRows(w, fresh.length) : [];
  fresh.forEach((spot, k) => {
    changes.push(...positionChanges(w, addedIds[k], spot.lat, spot.lng));
    changes.push({ id: addedIds[k], c: keyCol, value: spot.key });
    if (spot.rounds) changes.push({ id: addedIds[k], c: roundsCol, value: spot.rounds });
  });

  const { before, patch } = setCells(w, changes);
  return {
    yoursInTracker: claimed.size,
    newlyMatched,
    added: addedIds.length,
    released,
    changed: changes.length > 0 || w.ds.headers.length > headerCount,
    patch,
    undo: () => {
      deleteRows(w, addedIds);
      setCells(w, before);
      while (w.ds.headers.length > headerCount) popColumn(w);
      w.ds.roles = rolesBefore;
    },
  };
}

/** The spot key of a row, if the tracker has it. */
export function rowSpotKey(w: Working, r: number): string {
  const c = findColumn(w, KEY_HEADER);
  return c === -1 ? '' : (w.ds.cols[c][r] ?? '');
}

/** Rows marked as tracker spots (for the "Not in tracker" filter and badges). */
export function trackerKeyColumn(w: Working): number {
  return findColumn(w, KEY_HEADER);
}
