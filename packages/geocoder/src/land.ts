/**
 * Land or sea? OpenStreetMap's coastline (through Overture Maps), within
 * 10 m, built by scripts/build-geocoding.py. Lakes and rivers count as land:
 * only the sea is water.
 *
 * The whole coastline is ~20 million vertices, so it ships in tiles fetched
 * only where a point is checked. A small index (land/index.json) says, per
 * 1-degree cell, whether it's all water, all land, or coastal and in which
 * tile; most checks (inland, open sea) need no tile at all.
 *
 * Until a cell's tile is in (on its way, or offline and never cached), the
 * coarse coastline answers: the same coastline within 500 m, one ~1 MB file
 * loaded with the index, so it's cached for offline use from the first land
 * check on.
 *
 * landAt answers synchronously: true / false, or null when nothing can answer
 * yet (it starts loading what it needs). landVersion changes when the coarse
 * map or the precise tile arrives, so a caller that read it asks again.
 */

import { createReadable, type Readable } from '@tpg-kit/base';
import type { GeocoderIndex } from './geocoder-index';
import { loadMap } from './geocoder-load';
import { LAND_INDEX_VERSION } from './geocoding-version';
import { dataUrl, fetch } from './platform';

const base = () => `${dataUrl()}geocoding/land/`;
const RETRY_MS = 30_000;

interface LandIndex {
  /** 2 bits per 1-degree cell (row-major from -180, -90): 0 sea, 1 land, 2 coastal. */
  cells: Uint8Array;
  /** Per cell: the tile holding its coastline, or -1. */
  tileOf: Int32Array;
  tiles: { x: number; y: number; size: number; file: string }[];
  /** The coarse coastline's file. */
  coarse: string;
}

let index: LandIndex | null = null;
let indexLoading: Promise<LandIndex | null> | null = null;
/** Cells asked about before the index arrived: their tiles load as soon as it does. */
const wanted = new Set<number>();
const MAX_WANTED = 10_000;
let indexFailedAt = -Infinity;
const tiles = new Map<number, GeocoderIndex>();
const tileLoading = new Map<number, Promise<void>>();
const tileFailedAt = new Map<number, number>();
let coarse: GeocoderIndex | null = null;
let coarseLoading: Promise<GeocoderIndex | null> | null = null;
let coarseFailedAt = -Infinity;
const version = createReadable(0);
const bump = () => version.set(version.get() + 1);
/** Changes whenever landAt's answers may have: the index, the coarse coastline or a tile arrived. */
export const landVersion: Readable<number> = version;

/** Parse index.json (exported for tests, which read the file from disk). */
export function parseLandIndex(json: { cells: string; coarse: string; tiles: [number, number, number, string][] }): LandIndex {
  const cells = Uint8Array.from(atob(json.cells), (c) => c.charCodeAt(0));
  const tileOf = new Int32Array(360 * 180).fill(-1);
  const list = json.tiles.map(([x, y, size, file]) => ({ x, y, size, file }));
  list.forEach((t, i) => {
    for (let cy = t.y; cy < Math.min(180, t.y + t.size); cy++) for (let cx = t.x; cx < Math.min(360, t.x + t.size); cx++) tileOf[cy * 360 + cx] = i;
  });
  return { cells, tileOf, tiles: list, coarse: json.coarse };
}

/** The 1-degree cell of a point (longitude wrapped). */
export function landCell(lat: number, lng: number): number {
  if (lng > 180 || lng < -180) lng = ((((lng + 180) % 360) + 360) % 360) - 180;
  const cx = Math.min(359, Math.max(0, Math.floor(lng + 180)));
  const cy = Math.min(179, Math.max(0, Math.floor(lat + 90)));
  return cy * 360 + cx;
}

export function cellState(ix: LandIndex, cell: number): number {
  return (ix.cells[cell >> 2] >> ((cell & 3) * 2)) & 3;
}

/** The grid a tile's index covers: its block of cells. */
export function tileGrid(t: LandIndex['tiles'][number]) {
  return { x0: t.x - 180, y0: t.y - 90, nx: Math.min(t.size, 360 - t.x), ny: Math.min(t.size, 180 - t.y) };
}

function loadIndex(): Promise<LandIndex | null> {
  if (indexLoading) return indexLoading;
  if (Date.now() - indexFailedAt < RETRY_MS) return Promise.resolve(null);
  indexLoading = (async () => {
    try {
      const response = await fetch(`${base()}index.json?v=${LAND_INDEX_VERSION}`);
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const ix = parseLandIndex(await response.json());
      index = ix;
      void loadCoarse(ix);
      for (const cell of wanted) if (cellState(ix, cell) === 2) void loadTile(ix, ix.tileOf[cell]);
      wanted.clear();
      bump();
      return ix;
    } catch (err) {
      console.error('[Land] Failed to load the coastline index:', err);
      indexFailedAt = Date.now();
      indexLoading = null;
      return null;
    }
  })();
  return indexLoading;
}

function loadCoarse(ix: LandIndex): Promise<GeocoderIndex | null> {
  if (coarse) return Promise.resolve(coarse);
  if (coarseLoading) return coarseLoading;
  if (Date.now() - coarseFailedAt < RETRY_MS) return Promise.resolve(null);
  coarseLoading = loadMap(`${base()}${ix.coarse}`)
    .then((map) => {
      coarse = map;
      bump();
      return map;
    })
    .catch((err) => {
      console.error('[Land] Failed to load the coarse coastline:', err);
      coarseFailedAt = Date.now();
      return null;
    })
    .finally(() => {
      coarseLoading = null;
    });
  return coarseLoading;
}

function loadTile(ix: LandIndex, t: number): Promise<void> {
  if (tiles.has(t)) return Promise.resolve();
  const busy = tileLoading.get(t);
  if (busy) return busy;
  if (Date.now() - (tileFailedAt.get(t) ?? -Infinity) < RETRY_MS) return Promise.resolve();
  const tile = ix.tiles[t];
  const job = loadMap(`${base()}${tile.file}`, tileGrid(tile))
    .then((map) => {
      tiles.set(t, map);
      bump();
    })
    .catch((err) => {
      console.error(`[Land] Failed to load coastline tile ${tile.file}:`, err);
      tileFailedAt.set(t, Date.now());
    })
    .finally(() => tileLoading.delete(t));
  tileLoading.set(t, job);
  return job;
}

/** Is the point on land? Precise where its tile is in, else coarse; null when neither is (yet). Ask again when landVersion changes. */
export function landAt(lat: number, lng: number): boolean | null {
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  const cell = landCell(lat, lng);
  if (!index) {
    if (wanted.size < MAX_WANTED) wanted.add(cell);
    void loadIndex();
    return null;
  }
  const state = cellState(index, cell);
  if (state !== 2) return state === 1;
  const t = index.tileOf[cell];
  const map = tiles.get(t);
  if (map) return map.lookup(lat, lng) >= 0;
  void loadTile(index, t);
  if (!coarse) {
    void loadCoarse(index);
    return null;
  }
  return coarse.lookup(lat, lng) >= 0;
}

/** Load whatever answering these points needs (resolves when it's in, or failed). */
export async function loadLandFor(points: ReadonlyArray<{ lat: number; lng: number }>): Promise<void> {
  const ix = index ?? (await loadIndex());
  if (!ix) return;
  const need = new Set<number>();
  for (const p of points) {
    if (!Number.isFinite(p.lat) || !Number.isFinite(p.lng)) continue;
    const cell = landCell(p.lat, p.lng);
    if (cellState(ix, cell) === 2 && !tiles.has(ix.tileOf[cell])) need.add(ix.tileOf[cell]);
  }
  await Promise.all([...need].map((t) => loadTile(ix, t)));
}

// ─── For code that can't wait (the host generator, simulations) ─────────────

export type LandCheck = (lat: number, lng: number) => boolean;

/**
 * A synchronous land test: precise where the cell's tile is loaded, the coarse
 * coastline (within 500 m) elsewhere. Resolves once the index and the coarse
 * coastline are in; null if they can't be loaded.
 */
export async function loadLandCheck(): Promise<LandCheck | null> {
  const ix = index ?? (await loadIndex());
  if (!ix) return null;
  const c = await loadCoarse(ix);
  if (!c) return null;
  return (lat, lng) => {
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return false;
    const cell = landCell(lat, lng);
    const state = cellState(ix, cell);
    if (state !== 2) return state === 1;
    return (tiles.get(ix.tileOf[cell]) ?? c).lookup(lat, lng) >= 0;
  };
}

/**
 * Load the precise tiles for every coastal cell these boxes ([west, south,
 * east, north], degrees) touch — if that's at most `max` tiles. Returns
 * whether they're all in (false: too many, or some failed).
 */
export async function preloadLandTiles(boxes: ReadonlyArray<readonly [number, number, number, number]>, max = 40): Promise<boolean> {
  const ix = index ?? (await loadIndex());
  if (!ix) return false;
  const need = new Set<number>();
  for (const [w, s, e, n] of boxes) {
    const x0 = Math.max(0, Math.floor(w + 180)),
      x1 = Math.min(359, Math.floor(e + 180));
    const y0 = Math.max(0, Math.floor(s + 90)),
      y1 = Math.min(179, Math.floor(n + 90));
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const cell = y * 360 + x;
        if (cellState(ix, cell) === 2) need.add(ix.tileOf[cell]);
        if (need.size > max) return false;
      }
    }
  }
  await Promise.all([...need].map((t) => loadTile(ix, t)));
  return [...need].every((t) => tiles.has(t));
}

/** The precise answer only: null when the point's tile isn't loaded (see loadLandFor). Not reactive. */
export function preciseLandAt(lat: number, lng: number): boolean | null {
  if (!index || !Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  const cell = landCell(lat, lng);
  const state = cellState(index, cell);
  if (state !== 2) return state === 1;
  const map = tiles.get(index.tileOf[cell]);
  return map ? map.lookup(lat, lng) >= 0 : null;
}
