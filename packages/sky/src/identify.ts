/**
 * Lost-in-space plate solving: which catalogue stars are these dots, and how
 * was the camera pointed? No prior pointing is needed — only a rough field of
 * view (from EXIF, or swept when there's none).
 *
 *  1. Seeds: the brightest star-like detections.
 *  2. Triangles of seeds, brightest first. Their three angular sides (from
 *     the pixel positions and a focal-length hypothesis) are looked up in an
 *     index of catalogue star PAIRS sorted by separation: the longest side
 *     picks candidate pairs, the other two sides must then fit a third star
 *     around them (with the same scale), and the triangle's handedness must
 *     match (an un-mirrored photo is a proper rotation of the sky).
 *  3. A hypothesis gets the rotation from Wahba's problem, must predict a
 *     catalogue star under at least one more seed, and is then grown: project
 *     the catalogue, match to detections within a shrinking radius, re-fit
 *     pointing + focal (+ distortion as the matches allow), repeat.
 *  4. Accepted only when the matches are overwhelmingly unlikely by chance:
 *     with N detections each covering πr², a random pointing hits a projected
 *     star with probability p; the binomial tail P(≥ m of n) must be < 10⁻¹⁰.
 *
 * Works in whatever sky frame `SkyObjects.dirs` is in (the solver passes
 * apparent EQD directions); R maps that frame into the camera frame.
 */

import { focalFromHfov, projectSky, type Intrinsics } from './camera';
import type { StarDetection } from './detect';
import { levenbergMarquardt } from './lm';
import { expRot, mulMM, wahba, type M3, type V3 } from './vec';

export interface SkyObjects {
  /** Unit direction vectors, packed xyz. */
  dirs: Float64Array;
  mags: Float32Array;
  count: number;
}

export interface PlateMatch {
  /** Index into the detections. */
  det: number;
  /** Index into the sky objects. */
  obj: number;
}

export interface PlateSolution {
  /** Sky frame → camera frame. */
  R: M3;
  K: Intrinsics;
  matches: PlateMatch[];
  /** RMS of the match residuals, pixels. */
  rmsPx: number;
  /** log₁₀ of the chance that this many matches happen at random. */
  log10FalseAlarm: number;
  /** Catalogue objects projected into the frame when scoring. */
  expected: number;
  /** Faintest magnitude that was scored. */
  depthMag: number;
  elapsedMs: number;
}

export interface PlateOptions {
  /** Horizontal FOV prior, degrees. Without one, 8°–125° is swept. */
  hfovDeg?: number;
  /** Relative 1σ of that prior (default 6%). */
  hfovRelSigma?: number;
  /** Give up after this long (default 15 s). */
  budgetMs?: number;
  /** Filled in with search counters, for tuning. */
  stats?: { triangles: number; hypotheses: number; grows: number };
}

const DEG = Math.PI / 180;
const NSEED = 16;

const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

function vec(o: SkyObjects, i: number): V3 {
  return [o.dirs[i * 3], o.dirs[i * 3 + 1], o.dirs[i * 3 + 2]];
}

// ── Pair index ───────────────────────────────────────────────────────────────

interface PairIndex {
  /** Pairs sorted by separation. */
  pairA: Int32Array;
  pairB: Int32Array;
  pairSep: Float64Array;
  /** Per-object neighbour lists, sorted by separation (CSR). */
  nbrStart: Map<number, [number, number]>;
  nbrId: Int32Array;
  nbrSep: Float64Array;
  magLimit: number;
}

function buildPairIndex(o: SkyObjects, magLimit: number, sepMax: number): PairIndex {
  const ids: number[] = [];
  for (let i = 0; i < o.count; i++) if (o.mags[i] < magLimit) ids.push(i);
  const cosMax = Math.cos(sepMax);
  const pa: number[] = [],
    pb: number[] = [],
    ps: number[] = [];
  const d = o.dirs;
  for (let x = 0; x < ids.length; x++) {
    const i = ids[x];
    const ix = d[i * 3],
      iy = d[i * 3 + 1],
      iz = d[i * 3 + 2];
    for (let y = x + 1; y < ids.length; y++) {
      const j = ids[y];
      const c = ix * d[j * 3] + iy * d[j * 3 + 1] + iz * d[j * 3 + 2];
      if (c < cosMax) continue;
      pa.push(i);
      pb.push(j);
      ps.push(Math.acos(Math.min(1, c)));
    }
  }
  const order = ps.map((_, k) => k).sort((a, b) => ps[a] - ps[b]);
  const pairA = Int32Array.from(order, (k) => pa[k]);
  const pairB = Int32Array.from(order, (k) => pb[k]);
  const pairSep = Float64Array.from(order, (k) => ps[k]);

  // Neighbour lists in CSR form, each sorted by separation (inherits pair order).
  const deg = new Map<number, number>();
  for (let k = 0; k < pairA.length; k++) {
    deg.set(pairA[k], (deg.get(pairA[k]) ?? 0) + 1);
    deg.set(pairB[k], (deg.get(pairB[k]) ?? 0) + 1);
  }
  const nbrStart = new Map<number, [number, number]>();
  let off = 0;
  for (const [id, n] of deg) {
    nbrStart.set(id, [off, off]);
    off += n;
  }
  const nbrId = new Int32Array(off),
    nbrSep = new Float64Array(off);
  for (let k = 0; k < pairA.length; k++) {
    for (const [a, b] of [
      [pairA[k], pairB[k]],
      [pairB[k], pairA[k]],
    ]) {
      const slot = nbrStart.get(a)!;
      nbrId[slot[1]] = b;
      nbrSep[slot[1]] = pairSep[k];
      slot[1]++;
    }
  }
  return { pairA, pairB, pairSep, nbrStart, nbrId, nbrSep, magLimit };
}

function lowerBound(a: Float64Array, v: number, lo = 0, hi = a.length): number {
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (a[mid] < v) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** Solid angle of a W×H frame at focal f (steradians). */
function frameSolidAngle(W: number, H: number, f: number): number {
  return 4 * Math.asin(Math.sin(Math.atan(W / 2 / f)) * Math.sin(Math.atan(H / 2 / f)));
}

/** Magnitude limit at which ~`perFrame` objects fall inside the frame. */
function magLimitFor(sortedMags: Float32Array, solidAngle: number, perFrame: number): number {
  const want = Math.min(sortedMags.length - 1, Math.ceil((perFrame * 4 * Math.PI) / solidAngle));
  return Math.max(2.5, Math.min(7.4, sortedMags[want]));
}

// ── Detection lookup ─────────────────────────────────────────────────────────

class DetGrid {
  private cells = new Map<number, number[]>();
  constructor(
    private dets: StarDetection[],
    private cell: number,
  ) {
    dets.forEach((d, i) => {
      const k = this.key(Math.floor(d.x / cell), Math.floor(d.y / cell));
      const list = this.cells.get(k);
      if (list) list.push(i);
      else this.cells.set(k, [i]);
    });
  }
  private key(cx: number, cy: number) {
    return cx * 100_003 + cy;
  }
  nearest(x: number, y: number, r: number): number {
    const c = this.cell,
      n = Math.ceil(r / c);
    const cx = Math.floor(x / c),
      cy = Math.floor(y / c);
    let best = -1,
      bestD = r * r;
    for (let dx = -n; dx <= n; dx++)
      for (let dy = -n; dy <= n; dy++) {
        const list = this.cells.get(this.key(cx + dx, cy + dy));
        if (!list) continue;
        for (const i of list) {
          const d = this.dets[i];
          const dd = (d.x - x) ** 2 + (d.y - y) ** 2;
          if (dd < bestD) {
            bestD = dd;
            best = i;
          }
        }
      }
    return best;
  }
}

// ── Scoring ──────────────────────────────────────────────────────────────────

/** log₁₀ P(X ≥ m), X ~ Binomial(n, p). */
export function log10BinomialTail(n: number, m: number, p: number): number {
  if (m <= 0) return 0;
  if (m > n) return -Infinity;
  if (p >= 1) return 0;
  if (p <= 0) return -Infinity;
  let lnC = 0;
  for (let k = 0; k < m; k++) lnC += Math.log((n - k) / (k + 1));
  let lnTerm = lnC + m * Math.log(p) + (n - m) * Math.log1p(-p);
  let lnSum = lnTerm;
  for (let k = m; k < n; k++) {
    lnTerm += Math.log((n - k) / (k + 1)) + Math.log(p) - Math.log1p(-p);
    if (lnTerm < lnSum - 40) break;
    lnSum = lnSum + Math.log1p(Math.exp(lnTerm - lnSum));
  }
  return Math.min(0, lnSum / Math.LN10);
}

interface Scored {
  matches: PlateMatch[];
  expected: number;
  depthMag: number;
}

/**
 * Project the catalogue (brightest first, until `want` objects have landed in
 * the frame) and pair each with the nearest unused detection within r.
 */
function matchCatalogue(
  R: M3,
  K: Intrinsics,
  o: SkyObjects,
  order: Int32Array,
  dets: StarDetection[],
  grid: DetGrid,
  W: number,
  H: number,
  r: number,
  want: number,
): Scored {
  const used = new Map<number, { obj: number; d2: number }>();
  let expected = 0,
    depthMag = -Infinity;
  for (let q = 0; q < order.length && expected < want; q++) {
    const i = order[q];
    const p = projectSky(R, K, vec(o, i));
    if (!p || p[0] < 0 || p[1] < 0 || p[0] > W || p[1] > H) continue;
    expected++;
    depthMag = o.mags[i];
    const j = grid.nearest(p[0], p[1], r);
    if (j < 0) continue;
    const d2 = (dets[j].x - p[0]) ** 2 + (dets[j].y - p[1]) ** 2;
    const prev = used.get(j);
    if (!prev || d2 < prev.d2) used.set(j, { obj: i, d2 });
  }
  return { matches: [...used].map(([det, v]) => ({ det, obj: v.obj })), expected, depthMag };
}

interface PlateState {
  R: M3;
  K: Intrinsics;
}

/** Least-squares pointing + focal (+ distortion / centre as the match count allows). */
export function fitPlate(start: PlateState, matches: PlateMatch[], dets: StarDetection[], o: SkyObjects, W: number, H: number): PlateState {
  const m = matches.length;
  const withK1 = m >= 12,
    withK2 = m >= 30,
    withC = m >= 40;
  const dim = 4 + (withK1 ? 1 : 0) + (withK2 ? 1 : 0) + (withC ? 2 : 0);
  const sig = matches.map((mt) => Math.hypot(dets[mt.det].sigma, 0.3));
  const dirs = matches.map((mt) => vec(o, mt.obj));
  const priorRows = (withK1 ? 1 : 0) + (withK2 ? 1 : 0) + (withC ? 2 : 0);
  const res = levenbergMarquardt<PlateState>(
    {
      dim,
      steps: [1e-6, 1e-6, 1e-6, 1e-6, 1e-5, 1e-5, 0.01, 0.01],
      retract: (s, d) => {
        let k = 4;
        const K: Intrinsics = { ...s.K, f: s.K.f * (1 + d[3]) };
        if (withK1) K.k1 += d[k++];
        if (withK2) K.k2 += d[k++];
        if (withC) {
          K.cx += d[k++];
          K.cy += d[k++];
        }
        return { R: mulMM(expRot([d[0], d[1], d[2]]), s.R), K };
      },
      residuals: (s) => {
        const r = new Float64Array(2 * m + priorRows);
        for (let i = 0; i < m; i++) {
          const p = projectSky(s.R, s.K, dirs[i]);
          const det = dets[matches[i].det];
          r[2 * i] = p ? (p[0] - det.x) / sig[i] : 1e3;
          r[2 * i + 1] = p ? (p[1] - det.y) / sig[i] : 1e3;
        }
        let k = 2 * m;
        if (withK1) r[k++] = s.K.k1 / 0.2;
        if (withK2) r[k++] = s.K.k2 / 0.2;
        if (withC) {
          r[k++] = (s.K.cx - W / 2) / (0.03 * W);
          r[k++] = (s.K.cy - H / 2) / (0.03 * W);
        }
        return r;
      },
    },
    start,
    { maxIter: 30 },
  );
  return res.state;
}

function rmsOf(s: PlateState, matches: PlateMatch[], dets: StarDetection[], o: SkyObjects): number {
  let sum = 0;
  for (const mt of matches) {
    const p = projectSky(s.R, s.K, vec(o, mt.obj));
    const d = dets[mt.det];
    sum += p ? (p[0] - d.x) ** 2 + (p[1] - d.y) ** 2 : 1e6;
  }
  return Math.sqrt(sum / Math.max(1, matches.length));
}

// ── The solver ───────────────────────────────────────────────────────────────

function focalCandidates(W: number, opts: PlateOptions): number[] {
  const out: number[] = [];
  if (opts.hfovDeg && opts.hfovDeg > 0) {
    const f0 = focalFromHfov(opts.hfovDeg, W);
    const bound = Math.max(0.08, 2.5 * (opts.hfovRelSigma ?? 0.06));
    out.push(f0);
    for (let k = 1; Math.log(1.04) * k <= bound; k++) out.push(f0 / Math.pow(1.04, k), f0 * Math.pow(1.04, k));
    return out;
  }
  const f60 = focalFromHfov(60, W);
  const fMin = focalFromHfov(125, W),
    fMax = focalFromHfov(8, W);
  out.push(f60);
  for (let k = 1; k < 200; k++) {
    const a = f60 / Math.pow(1.04, k),
      b = f60 * Math.pow(1.04, k);
    if (a < fMin && b > fMax) break;
    if (a >= fMin) out.push(a);
    if (b <= fMax) out.push(b);
  }
  return out;
}

function pickSeeds(dets: StarDetection[]): number[] {
  const top = dets.slice(0, 60);
  const median = (v: number[]) => v.sort((a, b) => a - b)[v.length >> 1];
  const medFwhm = median(top.map((d) => d.fwhm)) ?? 3;
  // Hand-held shots trail every star alike (elongation 2–3): judge roundness against the photo's own trail.
  const medElong = median(top.map((d) => d.elong)) ?? 1;
  const maxElong = Math.max(1.8, 1.3 * medElong);
  const seeds: number[] = [];
  for (let i = 0; i < dets.length && seeds.length < NSEED; i++) {
    const d = dets[i];
    if (d.elong > maxElong || d.fwhm > 3 * medFwhm) continue;
    seeds.push(i);
  }
  return seeds;
}

function camRay(d: StarDetection, f: number, W: number, H: number): V3 {
  const x = (d.x - W / 2) / f,
    y = (d.y - H / 2) / f;
  const n = Math.hypot(x, y, 1);
  return [x / n, y / n, 1 / n];
}

const ang = (a: V3, b: V3) => Math.acos(Math.max(-1, Math.min(1, a[0] * b[0] + a[1] * b[1] + a[2] * b[2])));
const det3 = (a: V3, b: V3, c: V3) => a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0]);

export function solvePlate(dets: StarDetection[], W: number, H: number, o: SkyObjects, opts: PlateOptions = {}): PlateSolution | null {
  const t0 = now();
  const budget = opts.budgetMs ?? 15_000;
  const seeds = pickSeeds(dets);
  if (seeds.length < 4) return null;

  const order = Int32Array.from({ length: o.count }, (_, i) => i).sort((a, b) => o.mags[a] - o.mags[b]);
  const sortedMags = Float32Array.from(order, (i) => o.mags[i]);
  const grid = new DetGrid(dets, Math.max(8, Math.round(W / 150)));
  const fCands = focalCandidates(W, opts);

  // One pair index per band of focal length (its magnitude depth and max separation).
  const indexCache = new Map<string, PairIndex>();
  const indexFor = (f: number): PairIndex => {
    const band = Math.round(Math.log(f) / Math.log(1.3));
    const key = String(band);
    let idx = indexCache.get(key);
    if (!idx) {
      const fBand = Math.pow(1.3, band - 0.5); // widest view in the band
      const omega = frameSolidAngle(W, H, fBand);
      const diag = 2 * Math.atan(Math.hypot(W, H) / 2 / fBand);
      idx = buildPairIndex(o, magLimitFor(sortedMags, omega, 40), Math.min(100 * DEG, diag * 1.05));
      indexCache.set(key, idx);
    }
    return idx;
  };

  const nDet = Math.min(dets.length, 300);
  const tried = new Set<number>();
  const stageOf = (top: number, r: number, want: number) => {
    const sub = dets.slice(0, top);
    return { dets: sub, grid: new DetGrid(sub, Math.max(8, Math.round(W / 150))), r, want };
  };
  // Detections are sorted brightest first, so a prefix is "the brightest N".
  const growStages = [stageOf(40, 0.02, 25), stageOf(100, 0.01, 60), stageOf(200, 0.005, 150), stageOf(nDet, 0.0025, Math.max(30, 2 * nDet))];

  const D = o.dirs;
  const angObj = (p: number, q: number) =>
    Math.acos(Math.max(-1, Math.min(1, D[p * 3] * D[q * 3] + D[p * 3 + 1] * D[q * 3 + 1] + D[p * 3 + 2] * D[q * 3 + 2])));
  const detObj = (p: number, q: number, r: number) =>
    D[p * 3] * (D[q * 3 + 1] * D[r * 3 + 2] - D[q * 3 + 2] * D[r * 3 + 1]) -
    D[p * 3 + 1] * (D[q * 3] * D[r * 3 + 2] - D[q * 3 + 2] * D[r * 3]) +
    D[p * 3 + 2] * (D[q * 3] * D[r * 3 + 1] - D[q * 3 + 1] * D[r * 3]);
  // Shape tolerance once the scale is pinned: a wrong focal length or unmodelled
  // distortion bends angles non-uniformly, by ~ε·⅔θ² — negligible for a
  // telephoto, about 1 % at the corners of a phone's main camera.
  const shapeFor = (f: number) => {
    const halfDiag = Math.atan(Math.hypot(W, H) / 2 / f);
    return 0.003 + 0.012 * Math.min(1.3, (halfDiag / 0.9) ** 2);
  };

  for (let k = 2; k < seeds.length; k++)
    for (let j = 1; j < k; j++)
      for (let i = 0; i < j; i++) {
        if (now() - t0 > budget) return null;
        if (opts.stats) opts.stats.triangles++;
        for (const f of fCands) {
          const idx = indexFor(f);
          const maxSep = idx.pairSep[idx.pairSep.length - 1];
          const SHAPE = shapeFor(f);
          // Scale slack between a focal hypothesis and the truth: half a 4 % step, plus the shape tolerance.
          const SLACK = 0.021 + SHAPE;
          const rays = [camRay(dets[seeds[i]], f, W, H), camRay(dets[seeds[j]], f, W, H), camRay(dets[seeds[k]], f, W, H)];
          const s01 = ang(rays[0], rays[1]),
            s02 = ang(rays[0], rays[2]),
            s12 = ang(rays[1], rays[2]);
          // Look up the SHORTEST side a–b (the fewest catalogue pairs share it); c is the third star.
          let a = 0,
            b = 1,
            c = 2,
            S = s01;
          if (s02 < S) {
            a = 0;
            b = 2;
            c = 1;
            S = s02;
          }
          if (s12 < S) {
            a = 1;
            b = 2;
            c = 0;
            S = s12;
          }
          const sAC = ang(rays[a], rays[c]),
            sBC = ang(rays[b], rays[c]);
          if (S < 0.4 * DEG || Math.max(sAC, sBC) > maxSep) continue;
          const camDet = det3(rays[a], rays[b], rays[c]);
          const noise = 3 * (2 / f);
          const lo = lowerBound(idx.pairSep, S * (1 - SLACK) - noise),
            hi = lowerBound(idx.pairSep, S * (1 + SLACK) + noise);
          for (let q = lo; q < hi; q++) {
            for (let swap = 0; swap < 2; swap++) {
              const A = swap ? idx.pairB[q] : idx.pairA[q];
              const B = swap ? idx.pairA[q] : idx.pairB[q];
              const nb = idx.nbrStart.get(A);
              if (!nb) continue;
              const from = lowerBound(idx.nbrSep, sAC * (1 - SLACK) - noise, nb[0], nb[1]);
              for (let t = from; t < nb[1] && idx.nbrSep[t] <= sAC * (1 + SLACK) + noise; t++) {
                const C = idx.nbrId[t];
                if (C === B) continue;
                // The long side A–C pins the scale; the other two sides must then fit tightly.
                const sc = idx.nbrSep[t] / sAC;
                if (Math.abs(angObj(B, C) - sc * sBC) > SHAPE * sc * sBC + noise) continue;
                if (Math.abs(idx.pairSep[q] - sc * S) > SHAPE * sc * sAC + noise) continue;
                if (Math.sign(detObj(A, B, C)) !== Math.sign(camDet)) continue;
                const key = (A * 32768 + B) * 32768 + C;
                if (tried.has(key)) continue;
                tried.add(key);
                const sol = tryHypothesis([seeds[i], seeds[j], seeds[k]], [a, b, c], [A, B, C], f / sc, idx, SHAPE);
                if (sol) return { ...sol, elapsedMs: now() - t0 };
              }
            }
          }
        }
      }
  return null;

  function tryHypothesis(seedIds: number[], abc: number[], objs: number[], f: number, idx: PairIndex, shape: number): Omit<PlateSolution, 'elapsedMs'> | null {
    const camVecs = abc.map((x) => camRay(dets[seedIds[x]], f, W, H));
    if (opts.stats) opts.stats.hypotheses++;
    // Pyramid check: another seed must be a catalogue star at the right
    // distances from all three — looked up through A's neighbour list, so a
    // wrong triangle costs a few comparisons, not a pass over the catalogue.
    const [A, B, C] = objs;
    const nb = idx.nbrStart.get(A)!;
    let confirmed = false;
    for (const sd of seeds) {
      if (seedIds.includes(sd)) continue;
      const d = camRay(dets[sd], f, W, H);
      const tA = ang(camVecs[0], d),
        tB = ang(camVecs[1], d),
        tC = ang(camVecs[2], d);
      const tol = shape * Math.max(tA, tB, tC) + 6 / f;
      const from = lowerBound(idx.nbrSep, tA - tol, nb[0], nb[1]);
      for (let t = from; t < nb[1] && idx.nbrSep[t] <= tA + tol; t++) {
        const Dq = idx.nbrId[t];
        if (Dq === B || Dq === C) continue;
        if (Math.abs(angObj(B, Dq) - tB) <= tol && Math.abs(angObj(C, Dq) - tC) <= tol) {
          confirmed = true;
          break;
        }
      }
      if (confirmed) break;
    }
    if (!confirmed) return null;
    if (opts.stats) opts.stats.grows++;
    const R0 = wahba(
      objs.map((x) => vec(o, x)),
      camVecs,
    );

    // Grow: match the brightest first with a generous radius, refit, then
    // go deeper with a tighter one — a loose radius over the whole catalogue
    // would mostly catch chance neighbours.
    let state: PlateState = { R: R0, K: { f, cx: W / 2, cy: H / 2, k1: 0, k2: 0 } };
    const want = Math.max(30, 2 * nDet);
    let scored: Scored | null = null;
    for (const [si, stage] of growStages.entries()) {
      scored = matchCatalogue(state.R, state.K, o, order, stage.dets, stage.grid, W, H, Math.max(3, stage.r * W), stage.want);
      // The cheap first look must already beat the triangle + its pyramid star.
      if (scored.matches.length < (si === 0 ? 5 : 4)) return null;
      state = fitPlate(state, scored.matches, stage.dets, o, W, H);
    }
    const finalR = Math.max(3, 0.0025 * W);
    scored = matchCatalogue(state.R, state.K, o, order, dets, grid, W, H, finalR, want);
    const m = scored.matches.length;
    const p = Math.min(1, (nDet * Math.PI * finalR * finalR) / (W * H));
    const lfa = log10BinomialTail(scored.expected, m, p);
    if (m < 6 || lfa > -10) return null;
    state = fitPlate(state, scored.matches, dets, o, W, H);
    return {
      R: state.R,
      K: state.K,
      matches: scored.matches,
      rmsPx: rmsOf(state, scored.matches, dets, o),
      log10FalseAlarm: lfa,
      expected: scored.expected,
      depthMag: scored.depthMag,
    };
  }
}
