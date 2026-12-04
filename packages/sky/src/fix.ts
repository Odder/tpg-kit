/**
 * The position fix: ONE maximum-likelihood model that explains every clue at
 * once, and reads the place off it.
 *
 * Unknowns (the state):
 *   R        sky (EQD) → camera rotation                       3
 *   z        the observer's zenith, a unit vector in EQD         2   ← the answer
 *   f, cx, cy, k₁, k₂   lens                                    5
 *   p₁, p₂, aspect      non-radial lens residue (tight priors)  3
 *   κ        refraction strength (pressure/temperature)          1
 *   D        sea-horizon dip (only when a horizon is marked)    (1)
 *
 * Evidence (whitened residuals — each divided by its own σ):
 *   stars        every identified star's pixel position. A star's apparent
 *                direction is its true direction lifted toward z by κ·R(h);
 *                that lift is the only star-borne information about z.
 *   accelerometer  the phone's gravity reading = the camera-frame "up", R·z.
 *   manual tilt  the same kind of reading, set by hand (pitch/roll against
 *                the horizon) with the σ the person says it deserves.
 *   held level   an assumption, not a measurement: the picture's horizontal
 *                edge was level (people hold phones square to the horizon).
 *                x_cam·(R·z) = 0 — the same as a vertical drawn down the
 *                middle of the photo. Its pull fades as cos(pitch): pointing
 *                straight up there's no "level", and it says nothing.
 *   verticals    a drawn vertical edge spans a plane through the camera that
 *                must contain "up": n·(R·z) = 0.
 *   sea horizon  points on it sit at altitude −D: b·(R·z) = −sin D.
 *   visibility   no star can be below the horizon (one-sided).
 *   priors       lens near its EXIF values and centred, κ from the weather /
 *                elevation, D from the eye height.
 *
 * z ↔ place: z = (cosφ cosθ, cosφ sinθ, sinφ), θ = GAST + λ. The covariance of
 * z's two tangent components (north, east) is the error ellipse, in radians of
 * arc — × 6371 km. A clock error σₜ adds ω·σₜ of pure east–west spread.
 *
 * Star σ = centroid noise ⊕ a fitted systematic floor (lens model limits,
 * JPEG, stacking) ⊕ 5 % of the refraction (real refraction varies with the
 * weather, worst near the horizon) ⊕ planet parallax. The systematic floor is
 * re-estimated until χ²/dof ≈ 1, so the ellipse is honest rather than
 * optimistic. Outliers (> 5σ) are dropped and the fit repeated.
 *
 * The picture's own wobble: a phone photo is merged from many frames, warped
 * for lens correction and read out by a rolling shutter in a moving hand, so
 * star positions also carry a SMOOTH error, alike for neighbouring stars,
 * that no lens polynomial describes. Treating it as independent per-star
 * noise counts the same error hundreds of times — and near the zenith,
 * where refraction is a sub-pixel smooth field itself, a 0.5-px merge warp
 * then "places" the photo a continent away (a real Pixel Night Sight shot
 * straight up from Denmark came out in Siberia, preferred by Δχ² = 24). So
 * the model includes a smooth warp field w(x, y) = Σ a_k·φ_k(x, y) — a
 * Gaussian-process prior in weight-space form — at two scales: mid-scale
 * bumps (frame merging), whose size σ_w is measured from the stars by
 * restricted ML (≈ 0 for a clean image, capped at 2 px), and frame-wide
 * low-order polynomials (lens-correction residue) with a fixed ~0.5 px
 * prior. The a_k are linear, so they're profiled out exactly (variable
 * projection: the LM state doesn't grow). Places are compared by −2·log L
 * with σ_w re-measured at each — and stars alone re-judge every multi-start
 * basin on that full model before choosing where to start.
 */

import { horizonDip, northEast, placeOfZenith, refraction, refractionScale, EARTH_ROTATION_RAD_PER_S } from './astro';
import { pixelRay, projectCam, type Intrinsics } from './camera';
import { unwrap, type LatLng } from './geometry';
import { jacobianAt, normalMatrix, levenbergMarquardt, type LmProblem } from './lm';
import { cross, dot, expRot, invertSPD, mulMM, mulMV, mulMtV, normalize, symEigen, tangentBasis, type M3, type V3 } from './vec';

const DEG = Math.PI / 180;
export const EARTH_RADIUS_KM = 6371.0;

export interface StarObs {
  /** Measured centroid, pixels. */
  x: number;
  y: number;
  /** Centroid 1σ, pixels. */
  sigma: number;
  /** Apparent geocentric direction, EQD. */
  dir: V3;
  mag: number;
  /** Planets: their largest possible parallax, radians (an extra σ). */
  parallax?: number;
}

export interface PixelPoint {
  x: number;
  y: number;
}

export interface VerticalLine {
  a: PixelPoint;
  b: PixelPoint;
}

export type VerticalSource = 'accelerometer' | 'manual' | 'level' | 'verticals' | 'horizon';
export type ClueSource = VerticalSource | 'refraction';

export interface FixInput {
  width: number;
  height: number;
  stars: StarObs[];
  /** Starting pointing + lens, from the plate solve. */
  R: M3;
  K: Intrinsics;
  /** Greenwich apparent sidereal time at the photo's moment, radians. */
  gastRad: number;
  /** 1σ uncertainty of the photo's time, seconds. */
  timeSigmaS: number;
  /** Camera-frame "up" from the phone's accelerometer. */
  accel?: { up: V3; sigmaDeg?: number };
  /** Camera-frame "up" from a tilt set by hand. */
  manual?: { up: V3; sigmaDeg: number };
  /** Assume the photo's horizontal edge was level, to within this roll σ. */
  level?: { sigmaDeg: number };
  verticals?: VerticalLine[];
  horizon?: { points: PixelPoint[]; heightM: number; heightSigmaM?: number };
  atmosphere?: { elevationM?: number; temperatureC?: number };
  /** EXIF focal length prior. */
  focalPrior?: { f: number; relSigma: number };
  /** 1σ of a hand-placed point or line end, pixels. */
  clickSigmaPx?: number;
}

export interface FixContribution {
  source: ClueSource;
  /** 1σ semi-major axis of the ellipse with ONLY this vertical clue (plus the stars), km; null = it can't place you. */
  sigmaKm: number | null;
  /** When it can't place you but does pin you to a line: that line's 1σ half-width, km. */
  lineKm: number | null;
}

export interface FixAgreement {
  source: VerticalSource;
  /** How far this clue's "up" is from the combined answer, degrees. */
  offsetDeg: number;
  /** Its own stated 1σ, degrees. */
  sigmaDeg: number;
}

export interface StarAltitude {
  /** Index into FixInput.stars. */
  star: number;
  /** Observed true altitude (refraction removed) relative to the fitted vertical, degrees. */
  altDeg: number;
  /** Where on Earth this star was straight overhead. */
  gp: { lat: number; lng: number };
}

/** 'line': the clues pin you to a line (`line`) but not to a place along it. */
export type FixQuality = 'fix' | 'weak' | 'line' | 'none';

export interface FixLine {
  /** Its centre, end to end (longitudes continuous across ±180°). */
  path: LatLng[];
  /** The 95 % band's two edges, point for point with `path` — draw it as quads between neighbours (one big ring breaks over a pole). */
  left: LatLng[];
  right: LatLng[];
  /** 95 % half-width across it, per point of `path`, km. */
  halfWidthKm: number[];
  lengthKm: number;
}

export interface FixResult {
  lat: number;
  lng: number;
  /** Covariance [[nn, ne], [ne, ee]] in km², time error included. */
  covKm: [[number, number], [number, number]];
  sigmaMajorKm: number;
  sigmaMinorKm: number;
  /** Direction of the major axis, degrees clockwise from north. */
  majorAzimuthDeg: number;
  quality: FixQuality;
  zenith: V3;
  /** "Up" in the camera frame. */
  upCam: V3;
  R: M3;
  K: Intrinsics;
  kappa: number;
  dipRad: number | null;
  /** Star residual RMS, pixels, and the systematic floor that made χ² honest. */
  rmsPx: number;
  systematicPx: number;
  /** RMS size of the fitted smooth image wobble at the stars, pixels (≈ 0 for a clean image). */
  warpPx: number;
  usedStars: number;
  outliers: number[];
  contributions: FixContribution[];
  agreement: FixAgreement[];
  altitudes: StarAltitude[];
  /** Pixel residual per star (NaN for outliers), for drawing. */
  residualPx: Array<[number, number]>;
  /** Other places that explain the stars nearly as well (stars-only fixes). */
  alternatives: FixAlternative[];
  /** Total χ² of the fit and its degrees of freedom. */
  chi2: number;
  dof: number;
  /**
   * Stars-only fixes: the 95 % region traced by profile likelihood (a closed
   * ring of points), which is what to draw — the ellipse would understate it.
   * Line answers draw `line`'s band instead.
   */
  region: Array<{ lat: number; lng: number }> | null;
  /** The clues fix a line rather than a place (quality 'line', or a bounded but long answer). */
  line: FixLine | null;
}

export interface FixAlternative {
  lat: number;
  lng: number;
  /** How much worse than the best the stars fit there (Δχ²; < 9 to be listed). */
  deltaChi2: number;
}

interface State {
  R: M3;
  z: V3;
  K: Intrinsics;
  kappa: number;
  dip: number;
}

/** Ellipse size (1σ semi-major) below which the answer is a fix, and below which it's at least a region. */
export const FIX_KM = 250;
export const WEAK_KM = 1500;
/** Across-line 1σ half-width under which a long answer is still worth drawing as a line (held level at ±3.5° is ~390 km). */
export const LINE_KM = 600;

const angleOf = (a: V3, b: V3) => Math.atan2(Math.hypot(...cross(a, b)), dot(a, b));

/** Visibility: a star can't be photographed more than this far below the astronomical horizon. */
const MIN_APPARENT_ALT = -1.5 * DEG;
const ACCEL_SIGMA_DEG = 1.5;
/** How far a "vertical" thing in the world may actually lean. */
const WORLD_VERTICAL_SIGMA = 0.15 * DEG;
/**
 * Prior σ of the non-radial lens terms (p₁, p₂, aspect): ~0.4 px at the edge
 * of a 4000-px frame — the size of residue a phone's lens correction leaves.
 */
const NON_RADIAL_SIGMA = 2e-4;
/** Residual refraction-model error, as a fraction of the refraction itself. */
const REFRACTION_MODEL_FRACTION = 0.05;

function apparentDir(s: V3, z: V3, kappa: number): V3 {
  const sz = dot(s, z);
  const h = Math.asin(Math.max(-1, Math.min(1, sz)));
  const ref = refraction(h, kappa);
  if (ref === 0) return s;
  let px = z[0] - sz * s[0],
    py = z[1] - sz * s[1],
    pz = z[2] - sz * s[2];
  const n = Math.hypot(px, py, pz);
  if (n < 1e-12) return s;
  px /= n;
  py /= n;
  pz /= n;
  const c = Math.cos(ref),
    sn = Math.sin(ref);
  return [s[0] * c + px * sn, s[1] * c + py * sn, s[2] * c + pz * sn];
}

// ── The smooth image wobble ──

/**
 * The wobble is a Gaussian process in weight-space form, at two scales, each
 * with its own size measured from the stars (restricted ML):
 *
 *  0. mid-scale: Gaussian bumps on a grid, one set for x and one for y —
 *     frame merging and rolling shutter;
 *  1. frame-wide: the low-order polynomial warps a lens model can't make —
 *     aspect, shear, and every quadratic and cubic — lens-correction residue.
 *     Without this scale, independent bumps call a large coherent warp
 *     unlikely and refraction from a far-off zenith "explains" it instead.
 *
 * Coefficients a_k ~ N(0, σ_g²) in pixels. All columns are whitened (each
 * star's rows ÷ its σ; rows interleaved x, y per star like the residuals)
 * and have the patterns of the camera's FREE terms projected out: pointing
 * and lens are free, so a wobble able to imitate them would trade with them
 * and run away. Refraction and the tightly-held non-radial lens terms are NOT
 * projected out — a warp that looks like those has nowhere else to go, and
 * competing with refraction is the point.
 */
interface Warp {
  M: number;
  /** (2n × M). */
  B: Float64Array;
  /** BᵀB. */
  G: number[][];
  /** Each column's scale: 0 = mid-scale bumps, 1 = frame-wide polynomials. */
  group: Uint8Array;
}

/** The size of each wobble scale, pixels: [mid-scale, frame-wide]. */
type WarpScales = [number, number];
/** Smallest size considered, pixels — at it a scale is effectively off. */
const WARP_MIN_PX = 0.01;
const WARP_MAX_PX = 2;
/**
 * The frame-wide scale's size is NOT measured: measured, it grows to swallow
 * the refraction field of a far-off zenith and the fit runs away (seen on a
 * real photo). It's a fixed prior instead — lens-correction residue up to
 * about half a pixel at the frame edge, like the tight p₁, p₂, aspect terms.
 */
const POLY_PX = 0.5;
const NO_WARP: WarpScales = [WARP_MIN_PX, POLY_PX];
/** Increment slots of the effectively free camera terms — rotation, f, cx, cy, k₁, k₂ (not the zenith 3–4, κ 10, or the tight p₁, p₂, aspect 11–13). */
const CAMERA_SLOTS = [0, 1, 2, 5, 6, 7, 8, 9];

/** Modified Gram–Schmidt: orthogonalise v against `basis` in place; append it (normalised) unless it was (nearly) dependent. */
function gramSchmidtPush(basis: Float64Array[], v: Float64Array): void {
  let n0 = 0;
  for (let r = 0; r < v.length; r++) n0 += v[r] * v[r];
  if (!(n0 > 0)) return;
  for (const u of basis) {
    let d = 0;
    for (let r = 0; r < v.length; r++) d += u[r] * v[r];
    for (let r = 0; r < v.length; r++) v[r] -= d * u[r];
  }
  let n1 = 0;
  for (let r = 0; r < v.length; r++) n1 += v[r] * v[r];
  if (n1 < 1e-10 * n0) return;
  const inv = 1 / Math.sqrt(n1);
  for (let r = 0; r < v.length; r++) v[r] *= inv;
  basis.push(v);
}

/**
 * Bumps: a grid fine enough to follow a frame-merge warp, coarse enough that
 * each sits on ~8+ stars (so they can't soak up single stars).
 * `cameraJ`: the star rows' Jacobian in PIXELS (2n rows × dim), at the fit.
 */
function makeWarp(inp: FixInput, idx: number[], sig: number[], cameraJ: Float64Array, dim: number): Warp | null {
  const n = idx.length;
  const long = n >= 160 ? 5 : n >= 60 ? 4 : n >= 24 ? 3 : 0;
  if (!long) return null;
  const R = 2 * n;
  const cols: Float64Array[] = [];
  const groups: number[] = [];
  // Mid-scale bumps.
  const [gx, gy] = inp.width >= inp.height ? [long, long - 1] : [long - 1, long];
  const sx = inp.width / gx,
    sy = inp.height / gy;
  const w = 0.7 * Math.max(sx, sy);
  for (let axis = 0; axis < 2; axis++)
    for (let a = 0; a < gx; a++)
      for (let b = 0; b < gy; b++) {
        const v = new Float64Array(R);
        idx.forEach((i, q) => {
          const dx = inp.stars[i].x - (a + 0.5) * sx,
            dy = inp.stars[i].y - (b + 0.5) * sy;
          v[2 * q + axis] = Math.exp(-(dx * dx + dy * dy) / (2 * w * w)) / sig[q];
        });
        cols.push(v);
        groups.push(0);
      }
  // Frame-wide polynomials, in coordinates that reach ±1 at the long edge (so a_k ≈ the warp there, px).
  const hx = inp.width / 2,
    hy = inp.height / 2,
    sc = Math.max(hx, hy);
  const pos = idx.map((i) => [(inp.stars[i].x - hx) / sc, (inp.stars[i].y - hy) / sc]);
  const field = (fx: (x: number, y: number) => number, fy: (x: number, y: number) => number) => {
    const v = new Float64Array(R);
    pos.forEach(([x, y], q) => {
      v[2 * q] = fx(x, y) / sig[q];
      v[2 * q + 1] = fy(x, y) / sig[q];
    });
    cols.push(v);
    groups.push(1);
  };
  const zero = () => 0;
  field(
    (x) => x,
    (_, y) => -y,
  ); // aspect
  field(
    (_, y) => y,
    (x) => x,
  ); // shear
  const monomials: Array<(x: number, y: number) => number> = [
    (x) => x * x,
    (x, y) => x * y,
    (_, y) => y * y,
    (x) => x * x * x,
    (x, y) => x * x * y,
    (x, y) => x * y * y,
    (_, y) => y * y * y,
  ];
  for (const mo of monomials) {
    field(mo, zero);
    field(zero, mo);
  }
  // Take the camera's free patterns out of every column.
  const cam: Float64Array[] = [];
  for (const j of CAMERA_SLOTS) {
    if (j >= dim) continue;
    const v = new Float64Array(R);
    for (let r = 0; r < R; r++) v[r] = cameraJ[r * dim + j] / sig[r >> 1];
    gramSchmidtPush(cam, v);
  }
  for (const v of cols)
    for (const u of cam) {
      let d = 0;
      for (let r = 0; r < R; r++) d += u[r] * v[r];
      for (let r = 0; r < R; r++) v[r] -= d * u[r];
    }
  const M = cols.length;
  const B = new Float64Array(R * M);
  cols.forEach((v, k) => {
    for (let r = 0; r < R; r++) B[r * M + k] = v[r];
  });
  const G = Array.from({ length: M }, () => new Array<number>(M).fill(0));
  for (let k = 0; k < M; k++)
    for (let l = k; l < M; l++) {
      let d = 0;
      const a = cols[k],
        b = cols[l];
      for (let r = 0; r < R; r++) d += a[r] * b[r];
      G[k][l] = G[l][k] = d;
    }
  return { M, B, G, group: Uint8Array.from(groups) };
}

/** Bᵀr for a whitened star-residual vector (2n, interleaved), read from r at `offset`. */
function warpProject(w: Warp, r: ArrayLike<number>, offset = 0): Float64Array {
  const t = new Float64Array(w.M);
  const R = w.B.length / w.M;
  for (let i = 0; i < R; i++) {
    const ri = r[offset + i];
    if (ri === 0) continue;
    for (let k = 0; k < w.M; k++) t[k] += w.B[i * w.M + k] * ri;
  }
  return t;
}

const scaleOf = (w: Warp, sc: WarpScales, k: number) => Math.max(WARP_MIN_PX, sc[w.group[k]]);

/** Cholesky of A = G + D⁻¹ (D = diag of each column's σ²): the posterior precision of the coefficients. */
function warpCholesky(w: Warp, sc: WarpScales): number[][] | null {
  const n = w.M;
  const L = w.G.map((row, k) => row.map((v, l) => v + (k === l ? 1 / scaleOf(w, sc, k) ** 2 : 0)));
  for (let j = 0; j < n; j++) {
    let d = L[j][j];
    for (let k = 0; k < j; k++) d -= L[j][k] * L[j][k];
    if (!(d > 0)) return null;
    L[j][j] = Math.sqrt(d);
    for (let i = j + 1; i < n; i++) {
      let t = L[i][j];
      for (let k = 0; k < j; k++) t -= L[i][k] * L[j][k];
      L[i][j] = t / L[j][j];
    }
    for (let k = j + 1; k < n; k++) L[j][k] = 0;
  }
  return L;
}

/** Solve L·Lᵀ·x = b. */
function cholSolve(L: number[][], b: ArrayLike<number>): Float64Array {
  const n = L.length,
    y = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    let v = b[i];
    for (let k = 0; k < i; k++) v -= L[i][k] * y[k];
    y[i] = v / L[i][i];
  }
  for (let i = n - 1; i >= 0; i--) {
    let v = y[i];
    for (let k = i + 1; k < n; k++) v -= L[k][i] * y[k];
    y[i] = v / L[i][i];
  }
  return y;
}

/**
 * The wobble's part of −2·log L for whitened star residuals r (their own rᵀr
 * left out): −tᵀA⁻¹t + log det(I + D·G), with t = Bᵀr, A = G + D⁻¹ and
 * log det(I + D·G) = log det A + log det D.
 */
function warpM2LogL(w: Warp, sc: WarpScales, t: Float64Array): number {
  const L = warpCholesky(w, sc);
  if (!L) return Infinity;
  const x = cholSolve(L, t);
  let quad = 0,
    ld = 0;
  for (let k = 0; k < w.M; k++) {
    quad += t[k] * x[k];
    ld += 2 * Math.log(L[k][k]) + 2 * Math.log(scaleOf(w, sc, k));
  }
  return -quad + ld;
}

/** log det(I + D·G) — the wobble's Occam term in −2·log L. */
function warpLogDet(w: Warp | null, sc: WarpScales): number {
  return w ? warpM2LogL(w, sc, new Float64Array(w.M)) : 0;
}

/** Restricted ML for the mid-scale wobble's size (the frame-wide one is a fixed prior): a coarse log grid, then a golden section. */
function fitWarpScales(w: Warp, r: ArrayLike<number>): WarpScales {
  const t = warpProject(w, r);
  const lo = Math.log(WARP_MIN_PX),
    hi = Math.log(WARP_MAX_PX);
  const cost = (u: number) => warpM2LogL(w, [Math.exp(u), POLY_PX], t);
  const N = 24;
  let best = lo,
    bestV = Infinity;
  for (let i = 0; i <= N; i++) {
    const u = lo + ((hi - lo) * i) / N,
      v = cost(u);
    if (v < bestV) (bestV = v), (best = u);
  }
  let a = Math.max(lo, best - (hi - lo) / N),
    c = Math.min(hi, best + (hi - lo) / N);
  const gr = (Math.sqrt(5) - 1) / 2;
  for (let it = 0; it < 30; it++) {
    const x1 = c - gr * (c - a),
      x2 = a + gr * (c - a);
    if (cost(x1) <= cost(x2)) c = x2;
    else a = x1;
  }
  return [Math.exp((a + c) / 2), POLY_PX];
}

/** The wobble taken out of whitened residuals r: r + B·a*, a* = −A⁻¹Bᵀr; and its effective parameter count tr(G·A⁻¹). */
function warpRemove(w: Warp | null, r: number[], sc: WarpScales): { post: number[]; dof: number } {
  const L = w ? warpCholesky(w, sc) : null;
  if (!w || !L) return { post: r.slice(), dof: 0 };
  const a = cholSolve(L, warpProject(w, r));
  const post = r.slice();
  for (let i = 0; i < post.length; i++) for (let k = 0; k < w.M; k++) post[i] -= w.B[i * w.M + k] * a[k];
  let tr = 0;
  for (let k = 0; k < w.M; k++) {
    const e = new Float64Array(w.M);
    e[k] = 1;
    const col = cholSolve(L, e);
    for (let l = 0; l < w.M; l++) tr += w.G[k][l] * col[l];
  }
  return { post, dof: tr };
}

interface Rows {
  stars: [number, number];
  visibility: [number, number];
  warp: [number, number] | null;
  accel: [number, number] | null;
  manual: [number, number] | null;
  level: [number, number] | null;
  verticals: [number, number] | null;
  horizon: [number, number] | null;
  priors: [number, number];
}

function buildProblem(
  inp: FixInput,
  starIdx: number[],
  starSigma: number[],
  lineSigma: number[],
  withDip: boolean,
  kappa0: number,
  kappaSigma: number,
  dip0: number,
  dipSigma: number,
  clickSigma: number,
  warp: Warp | null,
  warpScales: WarpScales,
) {
  const W = inp.width,
    H = inp.height;
  const nS = starIdx.length;
  // The wobble, profiled out: residual r̃ − B·a* with a* = A⁻¹Bᵀr̃ (A = BᵀB + D⁻¹), plus prior rows a*/σ.
  // Their squared sum is the wobble-marginalised χ², and its Gauss–Newton curvature is exactly Jᵀ(I + B·D·Bᵀ)⁻¹J.
  const L = warp ? warpCholesky(warp, warpScales) : null;
  const M = L ? warp!.M : 0;
  const nV = inp.verticals?.length ?? 0;
  const nH = inp.horizon?.points.length ?? 0;
  const accel = inp.accel;
  const accelBasis = accel ? tangentBasis(normalize(accel.up)) : null;
  const accelSigma = (accel?.sigmaDeg ?? ACCEL_SIGMA_DEG) * DEG;
  const manualBasis = inp.manual ? tangentBasis(normalize(inp.manual.up)) : null;
  const manualSigma = (inp.manual?.sigmaDeg ?? 1) * DEG;
  const levelSigma = Math.sin((inp.level?.sigmaDeg ?? 2) * DEG);
  const dim = withDip ? 15 : 14;

  const rows: Rows = { stars: [0, 0], visibility: [0, 0], warp: null, accel: null, manual: null, level: null, verticals: null, horizon: null, priors: [0, 0] };
  let m = 0;
  rows.stars = [m, (m += 2 * nS)];
  rows.visibility = [m, (m += nS)];
  if (M) rows.warp = [m, (m += M)];
  if (accel) rows.accel = [m, (m += 2)];
  if (manualBasis) rows.manual = [m, (m += 2)];
  if (inp.level) rows.level = [m, (m += 1)];
  if (nV) rows.verticals = [m, (m += nV)];
  if (nH) rows.horizon = [m, (m += nH)];
  const nPrior = 8 + (inp.focalPrior ? 1 : 0) + (withDip ? 1 : 0); // cx, cy, k1, k2, κ, p1, p2, aspect (+f) (+D)
  rows.priors = [m, (m += nPrior)];

  const problem: LmProblem<State> = {
    dim,
    steps: [1e-6, 1e-6, 1e-6, 1e-6, 1e-6, 1e-6, 0.01, 0.01, 1e-5, 1e-5, 1e-4, 1e-6, 1e-6, 1e-6, 1e-6],
    retract: (s, d) => {
      const { north, east } = northEast(s.z);
      const z = normalize([s.z[0] + d[3] * north[0] + d[4] * east[0], s.z[1] + d[3] * north[1] + d[4] * east[1], s.z[2] + d[3] * north[2] + d[4] * east[2]]);
      return {
        R: mulMM(expRot([d[0], d[1], d[2]]), s.R),
        z,
        K: {
          f: s.K.f * (1 + d[5]),
          cx: s.K.cx + d[6],
          cy: s.K.cy + d[7],
          k1: s.K.k1 + d[8],
          k2: s.K.k2 + d[9],
          p1: (s.K.p1 ?? 0) + d[11],
          p2: (s.K.p2 ?? 0) + d[12],
          aspect: (s.K.aspect ?? 0) + d[13],
        },
        kappa: s.kappa + d[10],
        dip: withDip ? s.dip + d[14] : s.dip,
      };
    },
    residuals: (s) => {
      const r = new Float64Array(m);
      const up = mulMV(s.R, s.z);
      for (let q = 0; q < nS; q++) {
        const st = inp.stars[starIdx[q]];
        const a = apparentDir(st.dir, s.z, s.kappa);
        const p = projectCam(s.K, mulMV(s.R, a));
        const o = rows.stars[0] + 2 * q;
        if (p) {
          r[o] = (p[0] - st.x) / starSigma[q];
          r[o + 1] = (p[1] - st.y) / starSigma[q];
        } else {
          r[o] = r[o + 1] = 1e3;
        }
        const hApp = Math.asin(Math.max(-1, Math.min(1, dot(a, s.z))));
        r[rows.visibility[0] + q] = hApp < MIN_APPARENT_ALT ? (hApp - MIN_APPARENT_ALT) / (0.25 * DEG) : 0;
      }
      if (M && L && rows.warp) {
        const o = rows.stars[0];
        const a = cholSolve(L, warpProject(warp!, r, o));
        for (let k = 0; k < M; k++) r[rows.warp[0] + k] = a[k] / scaleOf(warp!, warpScales, k);
        const B = warp!.B;
        for (let i = 0; i < 2 * nS; i++) {
          let x = 0;
          for (let k = 0; k < M; k++) x += B[i * M + k] * a[k];
          r[o + i] -= x;
        }
      }
      if (accelBasis && rows.accel) {
        r[rows.accel[0]] = dot(accelBasis[0], up) / accelSigma;
        r[rows.accel[0] + 1] = dot(accelBasis[1], up) / accelSigma;
      }
      if (manualBasis && rows.manual) {
        r[rows.manual[0]] = dot(manualBasis[0], up) / manualSigma;
        r[rows.manual[0] + 1] = dot(manualBasis[1], up) / manualSigma;
      }
      // Held level: the camera's x axis is horizontal — "up" has no x component.
      if (rows.level) r[rows.level[0]] = up[0] / levelSigma;
      if (rows.verticals) {
        inp.verticals!.forEach((ln, q) => {
          const n = normalize(cross(pixelRay(s.K, ln.a.x, ln.a.y), pixelRay(s.K, ln.b.x, ln.b.y)));
          r[rows.verticals![0] + q] = dot(n, up) / lineSigma[q];
        });
      }
      if (rows.horizon) {
        const sh = clickSigma / s.K.f;
        inp.horizon!.points.forEach((pt, q) => {
          r[rows.horizon![0] + q] = (dot(pixelRay(s.K, pt.x, pt.y), up) + Math.sin(s.dip)) / sh;
        });
      }
      let k = rows.priors[0];
      r[k++] = (s.K.cx - W / 2) / (0.02 * W);
      r[k++] = (s.K.cy - H / 2) / (0.02 * W);
      r[k++] = s.K.k1 / 0.15;
      r[k++] = s.K.k2 / 0.15;
      r[k++] = (s.kappa - kappa0) / kappaSigma;
      r[k++] = (s.K.p1 ?? 0) / NON_RADIAL_SIGMA;
      r[k++] = (s.K.p2 ?? 0) / NON_RADIAL_SIGMA;
      r[k++] = (s.K.aspect ?? 0) / NON_RADIAL_SIGMA;
      if (inp.focalPrior) r[k++] = (s.K.f - inp.focalPrior.f) / (inp.focalPrior.relSigma * inp.focalPrior.f);
      if (withDip) r[k++] = (s.dip - dip0) / dipSigma;
      return r;
    },
  };
  return { problem, rows, m };
}

/** Bearings and threshold for the stars-only profile-likelihood region (Δχ² = 5.99 ↔ 95 % for 2 parameters). */
const PROFILE_BEARINGS = 12;
const PROFILE_DCHI2 = 5.99;
/**
 * How much better (in −2·log L) the stars ALONE must fit one place than
 * another before I let that rule the other out. Their model — refraction law,
 * image wobble, lens — is approximate: on a real phone photo shot straight up,
 * modelling choices alone moved the true place's deficit from 6 to 27. Real
 * near-horizon refraction clears this easily; a sub-pixel preference doesn't.
 */
const STARS_SLACK = 20;

/** The same problem with the zenith held fixed (increment slots 3, 4 frozen). */
function freezeZenith(p: LmProblem<State>): LmProblem<State> {
  const keep = Array.from({ length: p.dim }, (_, i) => i).filter((i) => i !== 3 && i !== 4);
  return {
    dim: keep.length,
    steps: keep.map((i) => p.steps[i]),
    residuals: p.residuals,
    retract: (s, d) => {
      const full = new Array<number>(p.dim).fill(0);
      keep.forEach((i, k) => (full[i] = d[k]));
      return p.retract(s, full);
    },
  };
}

/** σ of n·up for a drawn line: click noise propagated through the plane normal, ⊕ real-world lean. */
function lineSigmaAt(K: Intrinsics, ln: VerticalLine, up: V3, click: number): number {
  const f = (ax: number, ay: number, bx: number, by: number) => dot(normalize(cross(pixelRay(K, ax, ay), pixelRay(K, bx, by))), up);
  const h = 0.5;
  let v = 0;
  const base = [ln.a.x, ln.a.y, ln.b.x, ln.b.y];
  for (let k = 0; k < 4; k++) {
    const p = base.slice(),
      m = base.slice();
    p[k] += h;
    m[k] -= h;
    const d = (f(p[0], p[1], p[2], p[3]) - f(m[0], m[1], m[2], m[3])) / (2 * h);
    v += d * d * click * click;
  }
  return Math.sqrt(v + WORLD_VERTICAL_SIGMA * WORLD_VERTICAL_SIGMA);
}

/** "Up" candidates in the camera frame from the drawn clues alone (before any star maths). */
function clueUp(inp: FixInput, K: Intrinsics): V3 | null {
  // A hand-set tilt first: someone who set it has looked at this photo.
  if (inp.manual) return normalize(inp.manual.up);
  if (inp.accel) return normalize(inp.accel.up);
  if (inp.verticals && inp.verticals.length >= 2) {
    const M = [
      [0, 0, 0],
      [0, 0, 0],
      [0, 0, 0],
    ];
    for (const ln of inp.verticals) {
      const n = normalize(cross(pixelRay(K, ln.a.x, ln.a.y), pixelRay(K, ln.b.x, ln.b.y)));
      for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) M[i][j] += n[i] * n[j];
    }
    const v = symEigen(M).vectors[0];
    return [v[0], v[1], v[2]];
  }
  if (inp.horizon && inp.horizon.points.length >= 2) {
    const M = [
      [0, 0, 0],
      [0, 0, 0],
      [0, 0, 0],
    ];
    for (const pt of inp.horizon.points) {
      const b = pixelRay(K, pt.x, pt.y);
      for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) M[i][j] += b[i] * b[j];
    }
    const v = symEigen(M).vectors[0];
    return [v[0], v[1], v[2]];
  }
  return null;
}

/** Of ±u, the one that puts the stars in the sky. */
function orientUp(u: V3, inp: FixInput): V3 {
  let above = 0;
  for (const st of inp.stars) above += Math.sign(dot(mulMV(inp.R, st.dir), u));
  return above >= 0 ? u : [-u[0], -u[1], -u[2]];
}

/** Evenly spread camera-frame "up" seeds under which every star is in the sky. */
function visibleUpSeeds(inp: FixInput, n: number): V3[] {
  const cams = inp.stars.map((st) => mulMV(inp.R, st.dir));
  const ok: V3[] = [];
  const N = 600;
  for (let i = 0; i < N; i++) {
    const y = 1 - (2 * (i + 0.5)) / N,
      r = Math.sqrt(1 - y * y),
      t = i * 2.399963229728653;
    const u: V3 = [r * Math.cos(t), y, r * Math.sin(t)];
    if (cams.every((c) => dot(c, u) > Math.sin(2 * DEG))) ok.push(u);
  }
  if (ok.length <= n) return ok;
  // Farthest-point sampling for an even spread.
  const picked: V3[] = [ok[0]];
  const dmin = ok.map((u) => 1 - dot(u, ok[0]));
  while (picked.length < n) {
    let best = 0;
    for (let i = 1; i < ok.length; i++) if (dmin[i] > dmin[best]) best = i;
    picked.push(ok[best]);
    for (let i = 0; i < ok.length; i++) dmin[i] = Math.min(dmin[i], 1 - dot(ok[i], ok[best]));
  }
  return picked;
}

function ellipse(cov: number[][]): { major: number; minor: number; azimuthDeg: number } {
  const [[a, b], [, c]] = cov;
  const tr = (a + c) / 2,
    d = Math.sqrt(Math.max(0, ((a - c) / 2) ** 2 + b * b));
  const l1 = tr + d,
    l2 = Math.max(0, tr - d);
  // Eigenvector of l1 in (north, east): azimuth = atan2(east, north).
  const az = Math.abs(b) > 1e-12 ? Math.atan2(l1 - a, b) : a >= c ? 0 : Math.PI / 2;
  return { major: Math.sqrt(l1), minor: Math.sqrt(l2), azimuthDeg: (((az / DEG) % 180) + 180) % 180 };
}

function zenithCovKm(J: Float64Array, m: number, dim: number, keep: (row: number) => boolean): number[][] | null {
  const A = normalMatrix(J, m, dim, keep);
  const C = invertSPD(A);
  if (!C) return null;
  const k = EARTH_RADIUS_KM;
  return [
    [C[3][3] * k * k, C[3][4] * k * k],
    [C[4][3] * k * k, C[4][4] * k * k],
  ];
}

export function solveFix(inp: FixInput): FixResult | null {
  if (inp.stars.length < 4) return null;
  const W = inp.width;
  const clickSigma = inp.clickSigmaPx ?? Math.max(1, W / 2500);
  const atm = inp.atmosphere ?? {};
  const kappa0 = refractionScale(atm.elevationM ?? 200, atm.temperatureC ?? 10);
  const kappaSigma = atm.elevationM !== undefined && atm.temperatureC !== undefined ? 0.04 * kappa0 : 0.12 * kappa0;
  const withDip = !!inp.horizon && inp.horizon.points.length > 0;
  const dip0 = withDip ? horizonDip(inp.horizon!.heightM) : 0;
  const hSig = inp.horizon?.heightSigmaM ?? Math.max(1, 0.3 * (inp.horizon?.heightM ?? 0));
  const dipSigma = withDip
    ? Math.hypot(0.5 * Math.abs(horizonDip(inp.horizon!.heightM + hSig) - horizonDip(Math.max(0, inp.horizon!.heightM - hSig))), 0.2 * dip0, (1 / 60) * DEG)
    : 1;

  // ── Starting vertical ──
  const seeds: V3[] = [];
  const fromClues = clueUp(inp, inp.K);
  if (fromClues) seeds.push(orientUp(fromClues, inp));
  else seeds.push(...visibleUpSeeds(inp, 24));
  if (!seeds.length) return null;

  let starIdx = inp.stars.map((_, i) => i);
  let systematic = 0.3;
  const sigmasFor = (s: State, idx: number[], floor = systematic) =>
    idx.map((i) => {
      const st = inp.stars[i];
      const h = Math.asin(Math.max(-1, Math.min(1, dot(st.dir, s.z))));
      const refr = REFRACTION_MODEL_FRACTION * refraction(h, s.kappa) * s.K.f;
      const plx = (st.parallax ?? 0) * s.K.f;
      return Math.sqrt(st.sigma ** 2 + floor ** 2 + refr ** 2 + plx ** 2);
    });
  const lineSigmasFor = (s: State) => (inp.verticals ?? []).map((ln) => lineSigmaAt(s.K, ln, mulMV(s.R, s.z), clickSigma));
  /** Model − measured star positions, pixels (no wobble); a star that can't be projected reads as a gross outlier, as in the fit. */
  const starResidualsPx = (s: State, idx: number[]) => {
    const dx: number[] = [],
      dy: number[] = [];
    for (const i of idx) {
      const st = inp.stars[i];
      const p = projectCam(s.K, mulMV(s.R, apparentDir(st.dir, s.z, s.kappa)));
      dx.push(p ? p[0] - st.x : 1e3);
      dy.push(p ? p[1] - st.y : 1e3);
    }
    return { dx, dy };
  };
  /** The star rows' Jacobian in pixels at s (what the camera model can do there). */
  const cameraJacobian = (s: State, idx: number[]) => {
    const { problem } = buildProblem(
      inp,
      idx,
      idx.map(() => 1),
      lineSigmasFor(s),
      withDip,
      kappa0,
      kappaSigma,
      dip0,
      dipSigma,
      clickSigma,
      null,
      NO_WARP,
    );
    return { J: jacobianAt(problem, s), dim: problem.dim };
  };
  const warpFor = (s: State, idx: number[], sig: number[]) => {
    const { J, dim } = cameraJacobian(s, idx);
    return makeWarp(inp, idx, sig, J, dim);
  };
  /** Whitened star residuals, interleaved x, y. */
  const whitened = (s: State, idx: number[], sig: number[]) => {
    const { dx, dy } = starResidualsPx(s, idx);
    const r: number[] = [];
    sig.forEach((v, q) => r.push(dx[q] / v, dy[q] / v));
    return r;
  };
  // The wobble's size starts unknown (off for the multi-start); the refinement measures it.
  let warpScales: WarpScales = NO_WARP;
  let warp: Warp | null = null;
  // The white floor starts at what the plate solve left (robustly: for 2-D
  // Gaussian errors the median |r|² is 2·ln 2·σ²). Starting from a guess far
  // below a trailed photo's real scatter lets the stars out-shout the priors
  // in the first round, and κ wanders off into a basin it never leaves.
  {
    const { dx, dy } = starResidualsPx({ R: inp.R, z: [0, 0, 1], K: inp.K, kappa: 0, dip: 0 }, starIdx);
    const e2 = dx.map((v, q) => v * v + dy[q] * dy[q]).sort((a, b) => a - b);
    const c2 = inp.stars.reduce((a, st) => a + st.sigma ** 2, 0) / inp.stars.length;
    systematic = Math.sqrt(Math.max(0.05 ** 2, e2[e2.length >> 1] / (2 * Math.LN2) - c2));
  }

  // ── Starting point(s). A drawn or measured vertical gives one basin; stars
  // alone get a multi-start on the brightest stars, and every distinct basin
  // is kept for the honesty check at the end. ──
  const basins: State[] = [];
  {
    const runs: Array<{ state: State; cost: number }> = [];
    for (const up of seeds) {
      const start: State = { R: inp.R, z: normalize(mulMtV(inp.R, up)), K: { ...inp.K }, kappa: kappa0, dip: dip0 };
      const subset = seeds.length > 1 ? starIdx.slice(0, 80) : starIdx;
      const { problem } = buildProblem(
        inp,
        subset,
        sigmasFor(start, subset),
        lineSigmasFor(start),
        withDip,
        kappa0,
        kappaSigma,
        dip0,
        dipSigma,
        clickSigma,
        null,
        NO_WARP,
      );
      const res = levenbergMarquardt(problem, start, { maxIter: seeds.length > 1 ? 25 : 60 });
      runs.push({ state: res.state, cost: res.cost });
    }
    runs.sort((a, b) => a.cost - b.cost);
    for (const r of runs) if (basins.every((b) => angleOf(b.z, r.state.z) > 0.5 * DEG)) basins.push(r.state);
  }
  let state: State = basins[0];

  // ── Refine: honest σ floor and wobble size, outlier rejection ──
  let outliers: number[] = [];
  let last: ReturnType<typeof levenbergMarquardt<State>> | null = null;
  let built: ReturnType<typeof buildProblem> | null = null;
  let warpRms = 0;
  for (let round = 0; round < 6; round++) {
    const sig0 = sigmasFor(state, starIdx);
    warp = warpFor(state, starIdx, sig0);
    built = buildProblem(inp, starIdx, sig0, lineSigmasFor(state), withDip, kappa0, kappaSigma, dip0, dipSigma, clickSigma, warp, warpScales);
    last = levenbergMarquardt(built.problem, state, { maxIter: 60 });
    state = last.state;
    // Re-measure the two kinds of error from the residuals at this fit: the
    // wobble's size (type-II ML) and, with the wobble taken out, the white
    // floor that makes χ²/dof ≈ 1. They trade off, so settle them together.
    const { J: camJ, dim } = cameraJacobian(state, starIdx);
    let sys = systematic,
      ws = warpScales;
    let errs: number[] = [],
      wobble: number[] = [];
    for (let inner = 0; inner < 4; inner++) {
      const sig = sigmasFor(state, starIdx, sys);
      const w = makeWarp(inp, starIdx, sig, camJ, dim);
      const r = whitened(state, starIdx, sig);
      ws = w ? fitWarpScales(w, r) : NO_WARP;
      const { post, dof } = warpRemove(w, r, ws);
      errs = sig.map((v, q) => (post[2 * q] ** 2 + post[2 * q + 1] ** 2) * v * v);
      wobble = sig.map((v, q) => ((post[2 * q] - r[2 * q]) ** 2 + (post[2 * q + 1] - r[2 * q + 1]) ** 2) * v * v);
      const base = sig.map((v) => v * v - sys * sys);
      const dofFrac = Math.max(0.5, 1 - (dim + dof) / Math.max(1, 2 * starIdx.length));
      const meanErr = errs.reduce((a, b) => a + b, 0) / (2 * errs.length) / dofFrac;
      const meanBase = base.reduce((a, b) => a + b, 0) / base.length;
      sys = Math.sqrt(Math.max(0.05 ** 2, meanErr - meanBase));
    }
    warpRms = Math.sqrt(wobble.reduce((a, b) => a + b, 0) / Math.max(1, wobble.length));
    // Drop > 5σ outliers (keep at least 6 stars).
    const sigNew = sigmasFor(state, starIdx, sys);
    const z = errs.map((e, q) => Math.sqrt(e) / sigNew[q]);
    const keep = starIdx.filter((_, q) => z[q] <= 5);
    const dropped = starIdx.filter((_, q) => z[q] > 5);
    const changed =
      Math.abs(sys - systematic) > 0.05 * systematic ||
      ws.some((v, g) => Math.abs(v - warpScales[g]) > 0.05 * warpScales[g] + WARP_MIN_PX) ||
      (dropped.length > 0 && keep.length >= 6);
    systematic = sys;
    warpScales = ws;
    if (dropped.length > 0 && keep.length >= 6) {
      outliers = outliers.concat(dropped);
      starIdx = keep;
    }
    if (!changed) break;
  }
  if (!last || !built) return null;
  // Final pass with the settled σ so the covariance matches the reported floor.
  {
    const sig = sigmasFor(state, starIdx);
    warp = warpFor(state, starIdx, sig);
    built = buildProblem(inp, starIdx, sig, lineSigmasFor(state), withDip, kappa0, kappaSigma, dip0, dipSigma, clickSigma, warp, warpScales);
  }
  last = levenbergMarquardt(built.problem, state, { maxIter: 30 });
  state = last.state;

  // ── Comparing places: −2·log L with the wobble's size re-measured where
  // each fit lands. One shared size (the best fit's) would be unfair to every
  // other place: at the best fit the zenith has already soaked up part of the
  // wobble, so its size there is the smallest any place needs. Coordinate
  // descent — fit at a size, re-measure the size there, fit again. ──
  const sigFinal = sigmasFor(state, starIdx);
  const refitAt = (start: State, holdZenith: boolean, maxIter: number) => {
    let sw = warpScales;
    let at = start;
    let res = null as ReturnType<typeof levenbergMarquardt<State>> | null;
    let problem = built!.problem;
    for (let k = 0; k < 3; k++) {
      problem = buildProblem(inp, starIdx, sigFinal, lineSigmasFor(start), withDip, kappa0, kappaSigma, dip0, dipSigma, clickSigma, warp, sw).problem;
      res = levenbergMarquardt(holdZenith ? freezeZenith(problem) : problem, at, { maxIter, tol: 1e-7 });
      at = res.state;
      if (!warp) break;
      const next = fitWarpScales(warp, whitened(res.state, starIdx, sigFinal));
      const settled = next.every((v, g) => Math.abs(v - sw[g]) <= 0.05 * sw[g] + WARP_MIN_PX);
      sw = next;
      if (settled) break;
    }
    const fin = buildProblem(inp, starIdx, sigFinal, lineSigmasFor(res!.state), withDip, kappa0, kappaSigma, dip0, dipSigma, clickSigma, warp, sw);
    const r = fin.problem.residuals(res!.state);
    const within = (i: number, rr: [number, number] | null) => !!rr && i >= rr[0] && i < rr[1];
    // The stars' own say (positions, wobble) apart from the rest (visibility, clues, priors).
    let stars = warpLogDet(warp, sw),
      rest = 0;
    for (let i = 0; i < r.length; i++) {
      if (within(i, fin.rows.stars) || within(i, fin.rows.warp)) stars += r[i] * r[i];
      else rest += r[i] * r[i];
    }
    return { res: res!, m2LogL: stars + rest, stars, rest, scales: sw };
  };
  let bestFit = refitAt(state, false, 20);
  // Stars alone: the multi-start ranked its basins on a quick, wobble-free
  // look at the brightest stars. Re-judge every basin on the full model and
  // carry on from the best — on a flat, wobbly likelihood the quick ranking
  // can pick a place the stars fit worse than one it set aside (a real photo
  // landed 64° from where its stars fit best).
  const basinFits = basins.length > 1 ? basins.map((b) => refitAt(b, false, 30)) : [];
  const better = basinFits.reduce((a, b) => (b.m2LogL < a.m2LogL ? b : a), bestFit);
  if (better !== bestFit && better.m2LogL < bestFit.m2LogL - 0.5) {
    state = better.res.state;
    warpScales = better.scales;
    warp = warpFor(state, starIdx, sigFinal);
    built = buildProblem(inp, starIdx, sigFinal, lineSigmasFor(state), withDip, kappa0, kappaSigma, dip0, dipSigma, clickSigma, warp, warpScales);
    last = levenbergMarquardt(built.problem, state, { maxIter: 30 });
    state = last.state;
    bestFit = refitAt(state, false, 20);
  }
  /**
   * Δ(−2·log L) from the best fit, with the stars' own preference discounted
   * by STARS_SLACK: what the clues and physical limits (stars above the
   * horizon) say counts in full; what refraction alone says counts only beyond
   * the model's own error.
   */
  const delta = (fit: { stars: number; rest: number }) => fit.rest - bestFit.rest + Math.max(0, fit.stars - bestFit.stars - STARS_SLACK);
  {
    const r = whitened(state, starIdx, sigFinal);
    const { post } = warpRemove(warp, r, warpScales);
    warpRms = Math.sqrt(
      sigFinal.reduce((a, v, q) => a + ((post[2 * q] - r[2 * q]) ** 2 + (post[2 * q + 1] - r[2 * q + 1]) ** 2) * v * v, 0) / Math.max(1, sigFinal.length),
    );
  }
  const { rows, m } = built;
  const dim = built.problem.dim;
  const J = last.jacobian;

  // ── Ellipse (time error adds east–west spread) ──
  const place = placeOfZenith(state.z, inp.gastRad);
  const timeKm = EARTH_RADIUS_KM * Math.cos(place.lat * DEG) * EARTH_ROTATION_RAD_PER_S * inp.timeSigmaS;
  const inRange = (row: number, r: [number, number] | null) => !!r && row >= r[0] && row < r[1];
  let covAll = zenithCovKm(J, m, dim, () => true);
  if (!covAll) return null;

  // ── Rival basins (stars alone): if another place explains the stars nearly
  // as well, the honest answer spans both. Re-fit each and fold the plausible
  // ones (Δ(−2·log L) < 9) into one moment-matched ellipse. ──
  const alternatives: FixAlternative[] = [];
  if (basins.length > 1) {
    const { north, east } = northEast(state.z);
    const parts: Array<{ w: number; dn: number; de: number; cov: number[][] }> = [{ w: 1, dn: 0, de: 0, cov: covAll }];
    for (const fit of basinFits) {
      const { res } = fit;
      const dchi2 = delta(fit);
      if (!(dchi2 < 9) || angleOf(res.state.z, state.z) < 0.2 * DEG) continue;
      const cov = zenithCovKm(res.jacobian, m, dim, () => true);
      if (!cov) continue;
      const dz = res.state.z;
      const ang = angleOf(dz, state.z);
      const dirN = dot(dz, north),
        dirE = dot(dz, east),
        dl = Math.hypot(dirN, dirE) || 1;
      parts.push({ w: Math.exp(-Math.max(0, dchi2) / 2), dn: (ang * EARTH_RADIUS_KM * dirN) / dl, de: (ang * EARTH_RADIUS_KM * dirE) / dl, cov });
      alternatives.push({ ...placeOfZenith(dz, inp.gastRad), deltaChi2: Math.max(0, dchi2) });
    }
    if (parts.length > 1) {
      const wsum = parts.reduce((a, p) => a + p.w, 0);
      const mix = [
        [0, 0],
        [0, 0],
      ];
      for (const p of parts) {
        mix[0][0] += (p.w * (p.cov[0][0] + p.dn * p.dn)) / wsum;
        mix[0][1] += (p.w * (p.cov[0][1] + p.dn * p.de)) / wsum;
        mix[1][1] += (p.w * (p.cov[1][1] + p.de * p.de)) / wsum;
      }
      mix[1][0] = mix[0][1];
      covAll = mix;
    }
  }
  covAll[1][1] += timeKm * timeKm;
  const el = ellipse(covAll);

  // ── A line: a clue that only fixes one direction (held level, one vertical)
  // pins you to a great circle — narrow across, long along. Walk along it:
  // at each station re-centre across the line on the clues, read the width
  // from their curvature (leaving the stars' weak say across out, which only
  // widens it), and re-fit the stars there for how well that stretch fits.
  // The line ends where Δ(−2·log L) crosses 5.99 (the stars' own say
  // discounted by STARS_SLACK) — usually where the stars would have set. ──
  const starsOnly = !rows.accel && !rows.manual && !rows.verticals && !rows.horizon && !rows.level;
  // What the clues ALONE pin down, the pointing held at the fit: their χ² as
  // a function of the zenith, whose curvature is a 2×2 information matrix.
  // One stiff direction and one soft is a line (held level, a single
  // vertical) — and whether it's a line is the clues' business, not the
  // stars' shaky local curvature's.
  const clueSet = starsOnly ? null : buildProblem(inp, [], [], lineSigmasFor(state), withDip, kappa0, kappaSigma, dip0, dipSigma, clickSigma, null, NO_WARP);
  const clueChi2 = (z: V3, only?: [number, number] | null) => {
    const r = clueSet!.problem.residuals({ ...state, z });
    let c = 0;
    for (let i = 0; i < r.length; i++) if (!only || (i >= only[0] && i < only[1])) c += r[i] * r[i];
    return c;
  };
  /** The clues' 1σ along their stiff and soft directions (km), and the soft direction. */
  const clueShape = (only?: [number, number] | null) => {
    const { north, east } = northEast(state.z);
    const at = (a: number, b: number): V3 =>
      normalize([state.z[0] + a * north[0] + b * east[0], state.z[1] + a * north[1] + b * east[1], state.z[2] + a * north[2] + b * east[2]]);
    const e = 2e-3;
    const fz = (a: number, b: number) => clueChi2(at(a, b), only);
    const f0 = fz(0, 0);
    // χ² ≈ dᵀ·I·d with I = ½·Hessian.
    const a = (fz(e, 0) + fz(-e, 0) - 2 * f0) / (2 * e * e);
    const c = (fz(0, e) + fz(0, -e) - 2 * f0) / (2 * e * e);
    const b = (fz(e, e) - fz(e, -e) - fz(-e, e) + fz(-e, -e)) / (8 * e * e);
    const mid = (a + c) / 2,
      half = Math.sqrt(Math.max(0, ((a - c) / 2) ** 2 + b * b));
    const stiff = mid + half,
      soft = mid - half;
    const [vn, ve] = Math.abs(b) > 1e-12 ? [b, soft - a] : a <= c ? [1, 0] : [0, 1];
    const vl = Math.hypot(vn, ve) || 1;
    const dir = normalize([(vn * north[0] + ve * east[0]) / vl, (vn * north[1] + ve * east[1]) / vl, (vn * north[2] + ve * east[2]) / vl]);
    const km = (l: number) => (l > 1e-12 ? EARTH_RADIUS_KM / Math.sqrt(l) : Infinity);
    return { stiffKm: km(stiff), softKm: km(soft), soft: dir, softAzDeg: (((Math.atan2(dot(dir, east), dot(dir, north)) / DEG) % 180) + 180) % 180 };
  };
  const shape = clueSet ? clueShape() : null;
  const lineType = !!shape && shape.stiffKm <= LINE_KM && shape.softKm > WEAK_KM;
  let region: Array<{ lat: number; lng: number }> | null = null;
  let regionMajorKm = 0;
  let unbounded = false;
  let line: FixLine | null = null;
  if (lineType && shape) {
    const along = shape.soft;
    const across = normalize(cross(state.z, along));
    const offset = (p: V3, u: number): V3 =>
      normalize([Math.cos(u) * p[0] + Math.sin(u) * across[0], Math.cos(u) * p[1] + Math.sin(u) * across[1], Math.cos(u) * p[2] + Math.sin(u) * across[2]]);
    const h = Math.max(1e-5, shape.stiffKm / EARTH_RADIUS_KM);
    const STEP = 3 * DEG,
      MAX_STEPS = 45;
    const stations: Array<{ s: number; c: V3; w: number }> = [];
    let ends = 0;
    for (const dir of [1, -1]) {
      let warm = state;
      for (let k = dir === 1 ? 0 : 1; ; k++) {
        if (k > MAX_STEPS) break;
        const t = dir * k * STEP;
        const p = normalize([
          Math.cos(t) * state.z[0] + Math.sin(t) * along[0],
          Math.cos(t) * state.z[1] + Math.sin(t) * along[1],
          Math.cos(t) * state.z[2] + Math.sin(t) * along[2],
        ]);
        // Re-centre across on the clues alone: two Newton steps on a three-point parabola.
        let u = 0,
          curv = 0;
        for (let it = 0; it < 2; it++) {
          const a = clueChi2(offset(p, u - h)),
            b = clueChi2(offset(p, u)),
            c = clueChi2(offset(p, u + h));
          curv = (a + c - 2 * b) / (h * h);
          if (!(curv > 0)) break;
          u -= (c - a) / (2 * h * curv);
        }
        if (!(curv > 0)) break;
        const centre = offset(p, u);
        const fit = refitAt({ ...warm, z: centre }, true, 12);
        warm = fit.res.state;
        const d = delta(fit);
        if (!(d < PROFILE_DCHI2)) {
          ends++;
          break;
        }
        // χ² ≈ (u − u*)²·curv/2 across → 95 % half-width √((5.99 − Δ)·2/curv).
        stations.push({ s: t, c: centre, w: Math.sqrt((2 * (PROFILE_DCHI2 - Math.max(0, d))) / curv) });
      }
    }
    stations.sort((a, b) => a.s - b.s);
    if (stations.length >= 2) {
      const path = unwrap(stations.map((st) => placeOfZenith(st.c, inp.gastRad)));
      // Each edge point on the same side of ±180° as its centre point.
      const near = (p: LatLng, i: number): LatLng => ({ lat: p.lat, lng: p.lng + 360 * Math.round((path[i].lng - p.lng) / 360) });
      const left = stations.map((st, i) => near(placeOfZenith(offset(st.c, st.w), inp.gastRad), i));
      const right = stations.map((st, i) => near(placeOfZenith(offset(st.c, -st.w), inp.gastRad), i));
      const lengthKm = (stations[stations.length - 1].s - stations[0].s) * EARTH_RADIUS_KM;
      line = { path, left, right, halfWidthKm: stations.map((st) => st.w * EARTH_RADIUS_KM), lengthKm };
      regionMajorKm = Math.max(...stations.map((st) => Math.abs(st.s))) * EARTH_RADIUS_KM;
      unbounded = ends < 2;
    }
  } else if (!fromClues) {
    // ── Stars alone: the likelihood is too flat and lopsided for a local
    // ellipse to mean much (refraction grows like tan z, so the curvature at
    // the best fit can be far from typical). Trace the real 95 % region instead:
    // along each of several bearings, hold the zenith at a growing distance,
    // re-fit everything else (wobble size included), and find where
    // Δ(−2·log L) crosses 5.99. ──
    const { north, east } = northEast(state.z);
    const zAt = (bearing: number, dist: number): V3 => {
      const t: V3 = [
        Math.cos(bearing) * north[0] + Math.sin(bearing) * east[0],
        Math.cos(bearing) * north[1] + Math.sin(bearing) * east[1],
        Math.cos(bearing) * north[2] + Math.sin(bearing) * east[2],
      ];
      return normalize([
        Math.cos(dist) * state!.z[0] + Math.sin(dist) * t[0],
        Math.cos(dist) * state!.z[1] + Math.sin(dist) * t[1],
        Math.cos(dist) * state!.z[2] + Math.sin(dist) * t[2],
      ]);
    };
    const probe = (bearing: number, dist: number, warm: State) => {
      const fit = refitAt({ ...warm, z: zAt(bearing, dist) }, true, 20);
      return { dchi2: delta(fit), state: fit.res.state };
    };
    const CAP = 60 * DEG;
    const start = Math.max(0.3 * DEG, el.major / EARTH_RADIUS_KM);
    region = [];
    for (let k = 0; k < PROFILE_BEARINGS; k++) {
      const bearing = (2 * Math.PI * k) / PROFILE_BEARINGS;
      let inside = 0,
        insideState: State = state,
        outside = NaN;
      for (let d = start; ; d *= 2) {
        if (d > CAP) {
          unbounded = true;
          inside = CAP;
          break;
        }
        const p = probe(bearing, d, insideState);
        if (p.dchi2 < PROFILE_DCHI2) {
          inside = d;
          insideState = p.state;
        } else {
          outside = d;
          break;
        }
      }
      if (Number.isFinite(outside)) {
        for (let b = 0; b < 4; b++) {
          const mid = (inside + outside) / 2;
          const p = probe(bearing, mid, insideState);
          if (p.dchi2 < PROFILE_DCHI2) {
            inside = mid;
            insideState = p.state;
          } else outside = mid;
        }
      }
      const r = Number.isFinite(outside) ? (inside + outside) / 2 : inside;
      regionMajorKm = Math.max(regionMajorKm, r * EARTH_RADIUS_KM);
      region.push(placeOfZenith(zAt(bearing, r), inp.gastRad));
    }
  }
  // A traced 95 % radius is quoted as a 1σ-equivalent (÷2.45). A line's width is the local one.
  const sigmaMajorKm = lineType && line ? Math.max(shape!.stiffKm, regionMajorKm / 2.45) : Math.max(el.major, regionMajorKm / 2.45);
  let quality: FixQuality = unbounded ? 'none' : sigmaMajorKm <= FIX_KM ? 'fix' : sigmaMajorKm <= WEAK_KM ? 'weak' : 'none';
  if (line && quality === 'none') quality = 'line';

  // ── What each clue achieves on its own (stars + priors always in) ──
  const base = (row: number) => inRange(row, rows.stars) || inRange(row, rows.visibility) || inRange(row, rows.warp) || inRange(row, rows.priors);
  const clueRowsOf = (source: VerticalSource) =>
    clueSet &&
    {
      accelerometer: clueSet.rows.accel,
      manual: clueSet.rows.manual,
      level: clueSet.rows.level,
      verticals: clueSet.rows.verticals,
      horizon: clueSet.rows.horizon,
    }[source];
  const contribution = (source: ClueSource, r: [number, number] | null): FixContribution => {
    // A clue that by itself only fixes a line is quoted as that line: the stars' local curvature along it is no basis for more.
    if (source !== 'refraction' && clueSet) {
      const own = clueShape(clueRowsOf(source));
      if (own.softKm > WEAK_KM) return { source, sigmaKm: null, lineKm: own.stiffKm <= LINE_KM ? own.stiffKm : null };
    }
    const cov = zenithCovKm(J, m, dim, (row) => base(row) || inRange(row, r));
    if (!cov) return { source, sigmaKm: null, lineKm: null };
    cov[1][1] += timeKm * timeKm;
    const e = ellipse(cov);
    // Beyond a region's worth of spread a clue isn't placing anyone — say so rather than quote a continent; a narrow line still counts.
    if (e.major <= WEAK_KM) return { source, sigmaKm: e.major, lineKm: null };
    return { source, sigmaKm: null, lineKm: e.minor <= LINE_KM ? e.minor : null };
  };
  // Stars alone, the local curvature is exactly what can't be trusted — quote the traced region's verdict instead.
  // With other clues, only a strong local refraction signal is quoted — widened by the slack the stars must clear.
  const refr = starsOnly ? null : contribution('refraction', null);
  const contributions: FixContribution[] = [
    starsOnly
      ? { source: 'refraction', sigmaKm: quality === 'none' ? null : sigmaMajorKm, lineKm: null }
      : {
          source: 'refraction',
          sigmaKm: refr!.sigmaKm !== null && refr!.sigmaKm <= FIX_KM ? refr!.sigmaKm * Math.sqrt((PROFILE_DCHI2 + STARS_SLACK) / PROFILE_DCHI2) : null,
          lineKm: null,
        },
  ];
  if (rows.accel) contributions.push(contribution('accelerometer', rows.accel));
  if (rows.manual) contributions.push(contribution('manual', rows.manual));
  if (rows.level) contributions.push(contribution('level', rows.level));
  if (rows.verticals) contributions.push(contribution('verticals', rows.verticals));
  if (rows.horizon) contributions.push(contribution('horizon', rows.horizon));

  // ── Does each vertical clue agree with the combined answer? ──
  const up = normalize(mulMV(state.R, state.z));
  const agreement: FixAgreement[] = [];
  if (inp.accel) {
    agreement.push({
      source: 'accelerometer',
      offsetDeg: Math.acos(Math.min(1, dot(normalize(inp.accel.up), up))) / DEG,
      sigmaDeg: inp.accel.sigmaDeg ?? ACCEL_SIGMA_DEG,
    });
  }
  if (inp.manual) {
    agreement.push({
      source: 'manual',
      offsetDeg: Math.acos(Math.min(1, dot(normalize(inp.manual.up), up))) / DEG,
      sigmaDeg: inp.manual.sigmaDeg,
    });
  }
  if (inp.level) {
    // The roll it implies, as the clue sees it (× cos pitch — near straight up it has no say).
    agreement.push({ source: 'level', offsetDeg: Math.asin(Math.min(1, Math.abs(up[0]))) / DEG, sigmaDeg: inp.level.sigmaDeg });
  }
  if (inp.verticals?.length) {
    const ls = lineSigmasFor(state);
    const offs = inp.verticals.map((ln) =>
      Math.abs(Math.asin(Math.max(-1, Math.min(1, dot(normalize(cross(pixelRay(state!.K, ln.a.x, ln.a.y), pixelRay(state!.K, ln.b.x, ln.b.y))), up))))),
    );
    agreement.push({
      source: 'verticals',
      offsetDeg: Math.sqrt(offs.reduce((a, b) => a + b * b, 0) / offs.length) / DEG,
      sigmaDeg: Math.sqrt(ls.reduce((a, b) => a + b * b, 0) / ls.length) / DEG,
    });
  }
  if (inp.horizon?.points.length) {
    const offs = inp.horizon.points.map((pt) => Math.abs(dot(pixelRay(state!.K, pt.x, pt.y), up) + Math.sin(state!.dip)));
    agreement.push({
      source: 'horizon',
      offsetDeg: Math.asin(Math.min(1, Math.sqrt(offs.reduce((a, b) => a + b * b, 0) / offs.length))) / DEG,
      sigmaDeg: clickSigma / state.K.f / DEG,
    });
  }

  // ── Star altitudes (celestial navigation's circles of position) and residuals ──
  const residualPx: Array<[number, number]> = inp.stars.map(() => [NaN, NaN]);
  let sq = 0;
  starIdx.forEach((i) => {
    const st = inp.stars[i];
    const p = projectCam(state!.K, mulMV(state!.R, apparentDir(st.dir, state!.z, state!.kappa)));
    if (p) {
      residualPx[i] = [st.x - p[0], st.y - p[1]];
      sq += (st.x - p[0]) ** 2 + (st.y - p[1]) ** 2;
    }
  });
  const altitudes: StarAltitude[] = starIdx.map((i) => {
    const st = inp.stars[i];
    const skyApp = mulMtV(state!.R, pixelRay(state!.K, st.x, st.y));
    const hApp = Math.asin(Math.max(-1, Math.min(1, dot(skyApp, state!.z))));
    let hTrue = hApp;
    for (let it = 0; it < 4; it++) hTrue = hApp - refraction(hTrue, state!.kappa);
    return { star: i, altDeg: hTrue / DEG, gp: placeOfZenith(st.dir, inp.gastRad) };
  });

  return {
    lat: place.lat,
    lng: place.lng,
    covKm: [
      [covAll[0][0], covAll[0][1]],
      [covAll[1][0], covAll[1][1]],
    ],
    sigmaMajorKm,
    sigmaMinorKm: lineType ? shape!.stiffKm : el.minor,
    majorAzimuthDeg: lineType ? shape!.softAzDeg : el.azimuthDeg,
    quality,
    zenith: state.z,
    upCam: up,
    R: state.R,
    K: state.K,
    kappa: state.kappa,
    dipRad: withDip ? state.dip : null,
    rmsPx: Math.sqrt(sq / Math.max(1, starIdx.length)),
    systematicPx: systematic,
    warpPx: warpRms,
    usedStars: starIdx.length,
    outliers,
    contributions,
    agreement,
    altitudes,
    residualPx,
    alternatives,
    chi2: 2 * last.cost,
    dof: m - dim - starIdx.length,
    region,
    line,
  };
}
