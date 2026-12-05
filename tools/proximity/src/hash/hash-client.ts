// The Hashed TPG's hash client (D37, D43, D60: a tool writes its own Worker entries): one client for the
// page, @tpg-kit/maplibre's createHashClient on maplibre-gl (whose protocol registry serves `tpghash://`,
// the field's two raster sources' tiles, HashFieldLayer.tsx), around a pool of this tool's Workers
// (./hash.worker.ts). The client, and with it the claim on `tpghash://`, is made on the first call:
// loading the module claims nothing (a dev server's hot reload of it loads). The pool's size is one
// fewer than the cores, 1 to 4 (navigator's, read when the client is made); its Workers come at the
// first search or tile, the protocol at the first field's URLs; a Worker that can't be made leaves
// everything on the main thread. The page, HashFieldLayer and HashSpeed import its five calls, the two
// tile constants and the types.
import { createHashClient, type HashClient } from '@tpg-kit/maplibre/hash';
import * as maplibregl from 'maplibre-gl';

export { HASH_TILE_SIZE, hashFieldMaxZoom } from '@tpg-kit/maplibre/hash';
export type { CellCount, FieldDetail, FieldSpec, HashSpeed, LatLngBox, NearSpot, SearchRun, Spot, TileRun } from '@tpg-kit/maplibre/hash';

let hash: HashClient | null = null;
const client = (): HashClient => (hash ??= createHashClient(maplibregl, () => new Worker(new URL('./hash.worker.ts', import.meta.url), { type: 'module' })));

/** Tile URL templates for the two raster sources showing this field: the wash and the marks. */
export const hashFieldUrls: HashClient['hashFieldUrls'] = (spec) => client().hashFieldUrls(spec);
/** The best submission spot in the regions. Jumps the tile queue. */
export const findBestSpot: HashClient['findBestSpot'] = (targets, regions) => client().findBestSpot(targets, regions);
/** The `count` cells nearest the photos whose hash lands within `winKm` of a target, nearest first. Jumps the tile queue. */
export const findNearSpots: HashClient['findNearSpots'] = (targets, winKm, photos, count, fudgeKm) =>
  client().findNearSpots(targets, winKm, photos, count, fudgeKm);
/** Every cell on Earth whose hash lands within `km` of a target, counted exactly, off the main thread. */
export const countCells: HashClient['countCells'] = (targets, km) => client().countCells(targets, km);
/** What the hashing has cost so far: a copy, safe to keep. */
export const hashSpeed: HashClient['hashSpeed'] = () => client().hashSpeed();
