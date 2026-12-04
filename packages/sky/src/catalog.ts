/**
 * The star catalogue: every Hipparcos star brighter than Hp 7.5 (23k stars,
 * ~300 KB), sorted brightest first — so "the N brightest stars" is simply the
 * first N entries. Built by scripts/build-star-catalog.mjs; layout documented
 * there.
 */

import type { CatalogLike } from './astro';

export interface StarCatalog extends CatalogLike {
  /** Hipparcos magnitude (≈ V), decoded. */
  mag: Float32Array;
  /** IAU proper name by catalogue index, for the brightest few hundred. */
  names: Map<number, string>;
}

export function parseStarCatalog(buffer: ArrayBuffer, names: Array<[number, string]> = []): StarCatalog {
  const view = new DataView(buffer);
  const magic = String.fromCharCode(view.getUint8(0), view.getUint8(1), view.getUint8(2), view.getUint8(3));
  if (magic !== 'TPGS' || view.getUint16(4, true) !== 1) throw new Error('Not a star catalogue');
  const count = view.getUint32(8, true);
  const epoch = view.getFloat32(12, true);
  const ra = new Float32Array(buffer, 16, count);
  const dec = new Float32Array(buffer, 16 + 4 * count, count);
  const pmra = new Int16Array(buffer, 16 + 8 * count, count);
  const pmde = new Int16Array(buffer, 16 + 10 * count, count);
  const magBytes = new Uint8Array(buffer, 16 + 12 * count, count);
  const mag = new Float32Array(count);
  for (let i = 0; i < count; i++) mag[i] = magBytes[i] / 20 - 2;
  return { count, epoch, ra, dec, pmra, pmde, mag, names: new Map(names) };
}

/** Number of catalogue stars brighter than `limit` (the catalogue is sorted). */
export function countBrighterThan(cat: { mag: Float32Array; count: number }, limit: number): number {
  let lo = 0,
    hi = cat.count;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (cat.mag[mid] < limit) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

export interface ConstellationFigure {
  id: string;
  name: string;
  /** Label position, J2000 [ra°, dec°]. */
  label: [number, number] | null;
  /** Polylines as flat [ra°, dec°, ra°, dec°, …], J2000. */
  lines: number[][];
}
