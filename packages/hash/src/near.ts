// The max-points spots nearest your photos: every input cell whose hash lands
// within the max-points radius of a target ("winning"), nearest first to any
// of the given photos.
//
// Best-first over dyadic input boxes, each on its own side of the prime
// meridian (the hash can't tell east from west, the map can). A box is only
// ever queued if bestInBox says something inside it wins — exact, so no
// winning cell is ever thrown away — and it is keyed by a lower bound on its
// distance to the nearest photo (that photo's distance to the box's middle,
// less the box's reach). A single winning cell comes out keyed by its exact
// distance, so cells come out in true distance order.
//
// With a fudge (a submission may sit that far from its photo), a winning cell
// is a patch: anywhere within the fudge of the cell will do. Distances are to
// the patch's edge, 0 for a photo already in it.
//
// About 70,000 cells on Earth land within 100 m of a given target (the
// output lattice is ~7 m² a point, ×16 places each), so the nearest one is
// tens of kilometres from a lone photo — and closer the more photos you have.

import { IN_BITS } from './sheet';
import { EARTH_RADIUS_KM, bestInBox, type PreparedTarget } from './invert';
import { spotOf, type Spot } from './search';

const IN_SCALE = 2 ** IN_BITS;
const DEG = Math.PI / 180;

/** Photos as unit vectors, in a k-d tree for "nearest photo to here". */
export class PhotoIndex {
  private readonly x: Float64Array;
  private readonly y: Float64Array;
  private readonly z: Float64Array;
  /** photo indices, laid out as an implicit balanced k-d tree */
  private readonly order: Int32Array;

  constructor(private readonly latlng: Float64Array) {
    const n = latlng.length / 2;
    this.x = new Float64Array(n);
    this.y = new Float64Array(n);
    this.z = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      const phi = latlng[2 * i] * DEG;
      const lam = latlng[2 * i + 1] * DEG;
      this.x[i] = Math.cos(phi) * Math.cos(lam);
      this.y[i] = Math.cos(phi) * Math.sin(lam);
      this.z[i] = Math.sin(phi);
    }
    this.order = Int32Array.from({ length: n }, (_, i) => i);
    this.build(0, n, 0);
  }

  get size() {
    return this.order.length;
  }

  /** Photo i's latitude and longitude, degrees. */
  at(i: number): [number, number] {
    return [this.latlng[2 * i], this.latlng[2 * i + 1]];
  }

  private coord(i: number, axis: number) {
    return axis === 0 ? this.x[i] : axis === 1 ? this.y[i] : this.z[i];
  }

  private build(lo: number, hi: number, depth: number) {
    if (hi - lo < 2) return;
    const axis = depth % 3;
    const slice = Array.from(this.order.subarray(lo, hi)).sort((a, b) => this.coord(a, axis) - this.coord(b, axis));
    this.order.set(slice, lo);
    const mid = (lo + hi) >> 1;
    this.build(lo, mid, depth + 1);
    this.build(mid + 1, hi, depth + 1);
  }

  /** The nearest photo to the unit vector q, and the squared chord to it. */
  nearest(qx: number, qy: number, qz: number): { i: number; chord2: number } {
    let best = -1;
    let bestD = Infinity;
    const visit = (lo: number, hi: number, depth: number) => {
      if (hi <= lo) return;
      const mid = (lo + hi) >> 1;
      const i = this.order[mid];
      const dx = this.x[i] - qx;
      const dy = this.y[i] - qy;
      const dz = this.z[i] - qz;
      const d = dx * dx + dy * dy + dz * dz;
      if (d < bestD) {
        bestD = d;
        best = i;
      }
      const axis = depth % 3;
      const diff = (axis === 0 ? qx : axis === 1 ? qy : qz) - this.coord(i, axis);
      const [nearLo, nearHi, farLo, farHi] = diff < 0 ? [lo, mid, mid + 1, hi] : [mid + 1, hi, lo, mid];
      visit(nearLo, nearHi, depth + 1);
      if (diff * diff < bestD) visit(farLo, farHi, depth + 1);
    };
    visit(0, this.order.length, 0);
    return { i: best, chord2: bestD };
  }

  /** Kilometres from (lat, lng) to the nearest photo, and which photo. */
  nearestKm(lat: number, lng: number): { i: number; km: number } {
    const phi = lat * DEG;
    const lam = lng * DEG;
    const { i, chord2 } = this.nearest(Math.cos(phi) * Math.cos(lam), Math.cos(phi) * Math.sin(lam), Math.sin(phi));
    return { i, km: 2 * Math.asin(Math.min(1, Math.sqrt(chord2) / 2)) * EARTH_RADIUS_KM };
  }
}

export interface NearSpot extends Spot {
  /** Index of the nearest photo. */
  photo: number;
  /** How far that photo is from the spot's patch (the cell grown by the fudge), km: 0 when it's in it. */
  fromKm: number;
}

interface Box {
  sign: number;
  p: number;
  k: number;
  q: number;
  m: number;
  side: 1 | -1;
  key: number;
  exact: boolean;
  photo: number;
}

function havKm(lat1: number, lng1: number, lat2: number, lng2: number) {
  const s = Math.sin(((lat2 - lat1) * DEG) / 2);
  const l = Math.sin(((lng2 - lng1) * DEG) / 2);
  return 2 * Math.asin(Math.min(1, Math.sqrt(s * s + Math.cos(lat1 * DEG) * Math.cos(lat2 * DEG) * l * l))) * EARTH_RADIUS_KM;
}

/**
 * The `count` winning cells nearest the photos, nearest first. Stops early
 * (with what it has) after `budget` box tests — far-flung photo sets with no
 * winner nearby can otherwise wander.
 */
export function nearestWinningSpots(
  targets: readonly PreparedTarget[],
  rawTargets: readonly { lat: number; lng: number }[],
  winKm: number,
  photos: PhotoIndex,
  count: number,
  fudgeKm = 0,
  budget = 300000,
): { spots: NearSpot[]; exhausted: boolean } {
  if (photos.size === 0 || targets.length === 0) return { spots: [], exhausted: false };
  const within = winKm / EARTH_RADIUS_KM;
  let tests = 0;

  // A box wins if any cell in it does; both sides share the answer. The cell
  // that showed it is kept: a child holding that cell wins without a test.
  const wins = new Map<string, [number, number] | null>();
  const witnessOf = (sign: number, p: number, k: number, q: number, m: number): [number, number] | null => {
    const key = `${sign}:${p}:${k}:${q}:${m}`;
    const known = wins.get(key);
    if (known !== undefined) return known;
    tests++;
    const best = bestInBox(targets, sign * IN_SCALE + k * 2 ** (IN_BITS - p), m * 2 ** (IN_BITS - q), p, q, within, true);
    const w: [number, number] | null = best.a >= 0 ? [best.a, best.b] : null;
    wins.set(key, w);
    return w;
  };
  const holds = (w: [number, number], sign: number, p: number, k: number, q: number, m: number) =>
    (w[0] >= IN_SCALE ? 1 : 0) === sign && Math.floor((w[0] % IN_SCALE) / 2 ** (IN_BITS - p)) === k && Math.floor(w[1] / 2 ** (IN_BITS - q)) === m;

  const latRange = (sign: number, p: number, k: number): [number, number] => {
    const lo = Math.asin(k / 2 ** p) / DEG;
    const hi = Math.asin(Math.min(1, (k + 1) / 2 ** p)) / DEG;
    return sign ? [lo, hi] : [-hi, -lo];
  };
  const lngRange = (q: number, m: number, side: 1 | -1): [number, number] => {
    const w = 180 / 2 ** q;
    return side > 0 ? [m * w, (m + 1) * w] : [-(m + 1) * w, -m * w];
  };

  const heap: Box[] = [];
  const push = (x: Box) => {
    heap.push(x);
    let i = heap.length - 1;
    while (i > 0) {
      const up = (i - 1) >> 1;
      if (heap[up].key <= heap[i].key) break;
      [heap[up], heap[i]] = [heap[i], heap[up]];
      i = up;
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
        if (l < heap.length && heap[l].key < heap[m].key) m = l;
        if (r < heap.length && heap[r].key < heap[m].key) m = r;
        if (m === i) break;
        [heap[m], heap[i]] = [heap[i], heap[m]];
        i = m;
      }
    }
    return top;
  };

  /** Queue a box known to win: keyed by its distance to the nearest photo (exact for a single cell). */
  const enqueue = (sign: number, p: number, k: number, q: number, m: number, side: 1 | -1) => {
    const [la, lb] = latRange(sign, p, k);
    const [ga, gb] = lngRange(q, m, side);
    if (p === IN_BITS && q === IN_BITS) {
      const lat = (sign ? 1 : -1) * (Math.asin((k + 0.5) / IN_SCALE) / DEG);
      const lng = side * (m + 0.5) * (180 / IN_SCALE);
      const near = photos.nearestKm(lat, lng);
      // to the cell's edge: the photo clamped into it (in the cell's frame of longitude)
      const [plat, plng] = photos.at(near.i);
      const shifted = plng + 360 * Math.round((lng - plng) / 360);
      const edge = havKm(plat, shifted, Math.min(lb, Math.max(la, plat)), Math.min(gb, Math.max(ga, shifted)));
      push({ sign, p, k, q, m, side, key: Math.max(0, edge - fudgeKm), exact: true, photo: near.i });
      return;
    }
    if (q === 0) {
      // half the world wide: no useful bound, and there are only four of these
      push({ sign, p, k, q, m, side, key: 0, exact: false, photo: -1 });
      return;
    }
    // the farthest point of a box under 180° wide from its middle is a corner
    const cLat = (la + lb) / 2;
    const cLng = (ga + gb) / 2;
    const reach = Math.max(havKm(cLat, cLng, la, ga), havKm(cLat, cLng, la, gb), havKm(cLat, cLng, lb, ga), havKm(cLat, cLng, lb, gb));
    const near = photos.nearestKm(cLat, cLng);
    push({ sign, p, k, q, m, side, key: Math.max(0, near.km - reach - fudgeKm), exact: false, photo: near.i });
  };

  for (const sign of [0, 1]) {
    if (!witnessOf(sign, 0, 0, 0, 0)) continue;
    enqueue(sign, 0, 0, 0, 0, 1);
    enqueue(sign, 0, 0, 0, 0, -1);
  }

  const out: NearSpot[] = [];
  while (heap.length && out.length < count) {
    if (tests > budget) return { spots: out, exhausted: true };
    const x = pop();
    if (x.exact) {
      const a = x.sign * IN_SCALE + x.k;
      out.push({ ...spotOf(rawTargets, a, x.m, x.side), photo: x.photo, fromKm: x.key });
      continue;
    }
    // split the longer side, so boxes stay square and their bounds tight
    const [la, lb] = latRange(x.sign, x.p, x.k);
    const [ga, gb] = lngRange(x.q, x.m, x.side);
    const tall = lb - la >= (gb - ga) * Math.cos((((la + lb) / 2) * Math.PI) / 180);
    const splitLat = x.q === IN_BITS || (x.p < IN_BITS && tall);
    const parent = wins.get(`${x.sign}:${x.p}:${x.k}:${x.q}:${x.m}`) ?? null;
    for (const half of [0, 1]) {
      const p = splitLat ? x.p + 1 : x.p;
      const k = splitLat ? 2 * x.k + half : x.k;
      const q = splitLat ? x.q : x.q + 1;
      const m = splitLat ? x.m : 2 * x.m + half;
      const key = `${x.sign}:${p}:${k}:${q}:${m}`;
      if (parent && holds(parent, x.sign, p, k, q, m) && !wins.has(key)) wins.set(key, parent);
      if (witnessOf(x.sign, p, k, q, m)) enqueue(x.sign, p, k, q, m, x.side);
    }
  }
  return { spots: out, exhausted: false };
}
