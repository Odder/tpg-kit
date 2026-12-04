// The best submission inside a region of the map (the screen, or around a
// click): best-first over dyadic input boxes, each scored by bestInBox — the
// exact best its inputs reach, not an estimate — so the first box that lies
// wholly inside the region holds the answer, and nothing outside it is ever
// expanded.

import { IN_BITS, decodeOutput, hashWords, type SheetHash } from './sheet';
import { EARTH_RADIUS_KM, bestInBox, cellCoordinates, cellPlace, type CellPlace, type PreparedTarget } from './invert';

const IN_SCALE = 2 ** IN_BITS;
const RAD = 180 / Math.PI;

export interface LatLngBox {
  latMin: number;
  latMax: number;
  lngMin: number;
  lngMax: number;
}

export interface Spot {
  /** Text to submit — hashes to `hashed`, checked (shortest from 6 places; see cellCoordinates). */
  text: { lat: string; lng: string };
  /** The input cell and its side of the prime meridian — to write it at other precisions. */
  a: number;
  b: number;
  side: 1 | -1;
  /** The input cell's middle and bounds. */
  cell: CellPlace;
  hashed: SheetHash;
  /** Hashed distance to the nearest target. */
  km: number;
}

/** A spot for an input cell on one side of the prime meridian. */
export function spotOf(targets: readonly { lat: number; lng: number }[], a: number, b: number, side: 1 | -1): Spot {
  const { p, q } = hashWords(a, b);
  const hashed = decodeOutput(p, q);
  const cell = cellPlace(a, b, side);
  return { text: cellCoordinates(a, b, side), a, b, side, cell, hashed, km: nearestKm(targets, hashed) };
}

export function nearestKm(targets: readonly { lat: number; lng: number }[], at: { lat: number; lng: number }): number {
  let best = Infinity;
  for (const t of targets) {
    const p1 = t.lat / RAD;
    const p2 = at.lat / RAD;
    const s = Math.sin((p2 - p1) / 2);
    const l = Math.sin((at.lng - t.lng) / RAD / 2);
    const d = 2 * Math.asin(Math.min(1, Math.sqrt(s * s + Math.cos(p1) * Math.cos(p2) * l * l)));
    best = Math.min(best, d * EARTH_RADIUS_KM);
  }
  return best;
}

type Relation = 0 | 1 | 2; // out, partly, in

function relate(lo: number, hi: number, boxLo: number, boxHi: number): Relation {
  if (hi < boxLo || lo > boxHi) return 0;
  return lo >= boxLo && hi <= boxHi ? 2 : 1;
}

interface Box {
  sign: number;
  p: number;
  k: number;
  q: number;
  m: number;
  angle: number;
  a: number;
  b: number;
}

/** Degrees of latitude a box covers. */
function latRange(sign: number, p: number, k: number): [number, number] {
  const lo = Math.asin(k / 2 ** p) * RAD;
  const hi = Math.asin(Math.min(1, (k + 1) / 2 ** p)) * RAD;
  return sign ? [lo, hi] : [-hi, -lo];
}

/** How a box sits in the region: its relation, and the meridian side to use when it's in. */
function placeBox(regions: readonly LatLngBox[], x: Box): { rel: Relation; side: 1 | -1; latIn: boolean; lngIn: boolean } {
  const [la, lb] = latRange(x.sign, x.p, x.k);
  const w = 180 / 2 ** x.q;
  const east: [number, number] = [x.m * w, (x.m + 1) * w];
  const west: [number, number] = [-(x.m + 1) * w, -x.m * w];
  let best: { rel: Relation; side: 1 | -1; latIn: boolean; lngIn: boolean } = { rel: 0, side: 1, latIn: false, lngIn: false };
  for (const r of regions) {
    const lat = relate(la, lb, r.latMin, r.latMax);
    if (!lat) continue;
    for (const [side, [lo, hi]] of [
      [1, east],
      [-1, west],
    ] as const) {
      const lng = relate(lo, hi, r.lngMin, r.lngMax);
      if (!lng) continue;
      const rel: Relation = lat === 2 && lng === 2 ? 2 : 1;
      if (rel > best.rel || (rel === best.rel && lng === 2 && !best.lngIn)) {
        best = { rel, side, latIn: lat === 2, lngIn: lng === 2 };
      }
    }
  }
  return best;
}

/**
 * The best submission whose spot lies in the region (a union of lat/lng boxes,
 * each within ±90°, ±180°). Exact: the first box popped that sits wholly in
 * the region reaches what nothing else in the region can beat.
 */
export function bestInRegion(
  targets: readonly PreparedTarget[],
  rawTargets: readonly { lat: number; lng: number }[],
  regions: readonly LatLngBox[],
  budget = 50000,
): Spot | null {
  const heap: Box[] = [];
  const push = (x: Box) => {
    heap.push(x);
    let i = heap.length - 1;
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (heap[parent].angle <= heap[i].angle) break;
      [heap[parent], heap[i]] = [heap[i], heap[parent]];
      i = parent;
    }
  };
  const pop = (): Box => {
    const top = heap[0];
    const last = heap.pop()!;
    if (heap.length) {
      heap[0] = last;
      let i = 0;
      for (;;) {
        const l = 2 * i + 1;
        const r = l + 1;
        let m = i;
        if (l < heap.length && heap[l].angle < heap[m].angle) m = l;
        if (r < heap.length && heap[r].angle < heap[m].angle) m = r;
        if (m === i) break;
        [heap[m], heap[i]] = [heap[i], heap[m]];
        i = m;
      }
    }
    return top;
  };
  const score = (sign: number, p: number, k: number, q: number, m: number) => {
    const x: Box = { sign, p, k, q, m, angle: Infinity, a: -1, b: -1 };
    if (!placeBox(regions, x).rel) return;
    const best = bestInBox(targets, sign * IN_SCALE + k * 2 ** (IN_BITS - p), m * 2 ** (IN_BITS - q), p, q);
    x.angle = best.angle;
    x.a = best.a;
    x.b = best.b;
    push(x);
  };
  score(1, 0, 0, 0, 0);
  score(0, 0, 0, 0, 0);
  let spent = 0;
  while (heap.length && spent++ < budget) {
    const x = pop();
    const place = placeBox(regions, x);
    if (place.rel === 2 || (x.p === IN_BITS && x.q === IN_BITS)) {
      return spotOf(rawTargets, x.a, x.b, place.side);
    }
    const splitLat = !place.latIn && x.p < IN_BITS;
    const splitLng = !place.lngIn && x.q < IN_BITS;
    // partly in, but the partial dimension is already fully resolved: split the other
    const lat = splitLat || (!splitLng && x.p < IN_BITS);
    const lng = splitLng || (!splitLat && !lat && x.q < IN_BITS);
    const ks = lat ? [2 * x.k, 2 * x.k + 1] : [x.k];
    const ms = lng ? [2 * x.m, 2 * x.m + 1] : [x.m];
    for (const k of ks) for (const m of ms) score(x.sign, lat ? x.p + 1 : x.p, k, lng ? x.q + 1 : x.q, m);
  }
  return null;
}
