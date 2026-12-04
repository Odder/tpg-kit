/**
 * Pinpoint solver — estimate where a photo was taken from.
 *
 * Input: landmarks that are visible in the photo, each with a horizontal pixel
 * position in the image and a real-world coordinate, plus the camera's
 * horizontal field of view.
 *
 * The maths is exact analytic geometry, not grid search:
 *
 * 1. Each landmark's pixel offset from the image centre gives a *relative*
 *    horizontal viewing angle (obs). The camera heading is unknown, but the
 *    angle BETWEEN two landmarks (δ = obsB − obsA) is known exactly.
 * 2. By the inscribed angle theorem, the set of positions from which two
 *    known points subtend a fixed angle δ is a circular arc through those
 *    points. Every landmark pair therefore pins the camera to one arc.
 * 3. With 3+ landmarks the arcs of consecutive pairs share a landmark, and
 *    their second intersection is the camera (classic three-point resection).
 *    With 4+ landmarks the intersections won't agree perfectly, so the best
 *    analytic candidate is refined with a damped Gauss–Newton least-squares
 *    fit over the bearing residuals (heading is eliminated analytically via
 *    the circular mean at every step).
 * 4. With only 2 landmarks the answer is the arc itself — the solver returns
 *    it so the UI can draw "you were somewhere on this line".
 *
 * Seeding (the arc constructions) happens on a local tangent plane around
 * the landmark centroid (x east / y north, metres); the refinement's
 * residuals, headings, distances and ray/wedge geometry all use exact
 * spherical formulas (great-circle bearings, haversine), so far, wide-angle
 * landmarks — where the flat plane's meridian-convergence error reaches
 * tenths of a degree at 30km+ — carry no systematic bias. The pair arcs are
 * also returned as lat/lng paths so the UI can show *how* the answer was
 * constructed.
 */

import type { Coordinate } from '@tpg-kit/base';

export interface PinpointObservation {
  id: string;
  /** Horizontal pixel position in the displayed (orientation-applied) image. */
  px: number;
  /**
   * Vertical pixel position of the click. Only used by the radial lens
   * correction (distortion depends on the 2D distance from the image
   * centre); omitting it degrades gracefully to a horizontal-only model.
   */
  py?: number;
  coord: Coordinate;
}

export interface PinpointSolveInput {
  observations: PinpointObservation[];
  hfovDeg: number;
  /** Width of the displayed (orientation-applied) image in pixels. */
  imageWidthPx: number;
  /** Height of the image — needed to centre the radial distortion model. */
  imageHeightPx?: number;
  /**
   * Optical centre override; defaults to the image centre. Off-centre crops
   * (Lightroom/darktable edits) move it — the FOV estimator reports where.
   */
  principalXPx?: number;
  principalYPx?: number;
  /**
   * Radial lens-distortion coefficient (Brown k₁, focal-normalised):
   * observed angle = atan(xₙ·(1 + k₁·r²)) with xₙ, yₙ in units of the focal
   * length. Negative ≈ barrel correction. 0 (default) = ideal pinhole.
   */
  distortionK1?: number;
  /**
   * How deep the drawn view reaches, metres — sizes the FOV wedge (and is
   * passed to the search cones by callers). Defaults to 1.18× the farthest
   * landmark; clamped to [500 m, 200 km].
   */
  viewDepthM?: number;
  /**
   * Camera pitch (optical axis elevation), degrees — positive = tilted up.
   * A level camera is 0. With a non-zero pitch the world azimuth of a ray no
   * longer equals atan(xₙ): it depends on the vertical click position too
   * (a landmark high in a tilted-up frame is bearing-shifted). 0 = ignore.
   */
  pitchDeg?: number;
  /**
   * Camera roll about the optical axis, degrees — positive = horizon tilted
   * down to the right (image rotated clockwise). 0 = level horizon. Roll
   * mixes the vertical click offset into the horizontal bearing.
   */
  rollDeg?: number;
}

export interface PinpointResidual {
  id: string;
  /** Bearing error in degrees — how far the sight line misses this landmark. */
  errorDeg: number;
  /** True bearing camera → landmark, degrees. */
  bearingDeg: number;
  /** Distance camera → landmark, metres. */
  distanceM: number;
  /**
   * Where this landmark's true bearing lands horizontally in the image for
   * the solved camera/heading — the vertical "should be here" line. Differs
   * from the clicked pixel by exactly the residual. May be non-finite or
   * outside the frame for a landmark the solution puts out of view.
   */
  predictedPx: number;
}

export interface PairArc {
  /** Ids of the two landmarks whose angular separation defines this arc. */
  a: string;
  b: string;
  /** The arc of positions consistent with that separation, as lat/lng path. */
  path: Coordinate[];
}

export interface PinpointRay {
  id: string;
  /** Camera → just past the landmark, so the sight line visibly passes through it. */
  path: Coordinate[];
}

export type PinpointSolution =
  | { status: 'insufficient'; validCount: number }
  | {
      /** Two landmarks: the camera is somewhere on this arc. */
      status: 'locus';
      arc: PairArc;
    }
  | {
      status: 'solved';
      camera: Coordinate;
      /** True heading of the optical axis, degrees clockwise from north. */
      headingDeg: number;
      /** RMS of the bearing residuals, degrees. */
      rmsDeg: number;
      /**
       * 1-sigma position uncertainty in metres, from the residual spread
       * propagated through the solve geometry. Null when the geometry is too
       * degenerate to estimate.
       */
      uncertaintyM: number | null;
      /** True when the fit has no redundancy (exactly 3 landmarks). */
      exactFit: boolean;
      residuals: PinpointResidual[];
      /** Construction arcs for consecutive landmark pairs — "the work". */
      arcs: PairArc[];
      /** Sight-line rays camera → each landmark. */
      rays: PinpointRay[];
      /** Field-of-view wedge polygon (camera + arc), lat/lng ring. */
      fovWedge: Coordinate[];
    };

const R_EARTH = 6371008.8;
const DEG = Math.PI / 180;

interface XY {
  x: number;
  y: number;
}

function wrapRad(a: number): number {
  a = a % (2 * Math.PI);
  if (a > Math.PI) a -= 2 * Math.PI;
  if (a < -Math.PI) a += 2 * Math.PI;
  return a;
}

function toXY(coord: Coordinate, ref: Coordinate): XY {
  return {
    x: (coord.lng - ref.lng) * DEG * Math.cos(ref.lat * DEG) * R_EARTH,
    y: (coord.lat - ref.lat) * DEG * R_EARTH,
  };
}

function toLatLng(p: XY, ref: Coordinate): Coordinate {
  return {
    lat: ref.lat + p.y / R_EARTH / DEG,
    lng: ref.lng + p.x / (R_EARTH * Math.cos(ref.lat * DEG)) / DEG,
  };
}

/** Bearing from `from` to `to` in radians, clockwise from north (flat plane). */
function bearingRad(from: XY, to: XY): number {
  return Math.atan2(to.x - from.x, to.y - from.y);
}

/**
 * Great-circle initial bearing, radians clockwise from north. The residuals
 * use this rather than the flat-plane bearing: the plane's error grows with
 * distance and azimuth (meridian convergence ≈ Δλ·sin(lat)/2 — several
 * tenths of a degree for landmarks 30km+ off to the side), which would read
 * as a systematic bias on exactly the far, wide-angle landmarks that anchor
 * a solve best.
 */
function sphericalBearingRad(from: Coordinate, to: Coordinate): number {
  const p1 = from.lat * DEG;
  const p2 = to.lat * DEG;
  const dl = (to.lng - from.lng) * DEG;
  return Math.atan2(Math.sin(dl) * Math.cos(p2), Math.cos(p1) * Math.sin(p2) - Math.sin(p1) * Math.cos(p2) * Math.cos(dl));
}

function haversineM(a: Coordinate, b: Coordinate): number {
  const dLat = (b.lat - a.lat) * DEG;
  const dLng = (b.lng - a.lng) * DEG;
  const s = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * DEG) * Math.cos(b.lat * DEG) * Math.sin(dLng / 2) ** 2;
  return 2 * R_EARTH * Math.asin(Math.sqrt(s));
}

/** Great-circle destination point from origin along a bearing. */
function destinationOf(origin: Coordinate, bearing: number, distM: number): Coordinate {
  const d = distM / R_EARTH;
  const p1 = origin.lat * DEG;
  const l1 = origin.lng * DEG;
  const p2 = Math.asin(Math.sin(p1) * Math.cos(d) + Math.cos(p1) * Math.sin(d) * Math.cos(bearing));
  const l2 = l1 + Math.atan2(Math.sin(bearing) * Math.sin(d) * Math.cos(p1), Math.cos(d) - Math.sin(p1) * Math.sin(p2));
  return { lat: p2 / DEG, lng: ((l2 / DEG + 540) % 360) - 180 };
}

function circularMean(angles: number[]): number {
  let sx = 0;
  let sy = 0;
  for (const a of angles) {
    sx += Math.sin(a);
    sy += Math.cos(a);
  }
  return Math.atan2(sx, sy);
}

export function hfovToFocalPx(hfovDeg: number, imageWidthPx: number): number {
  return imageWidthPx / (2 * Math.tan((hfovDeg * DEG) / 2));
}

/**
 * Relative horizontal viewing angle (world azimuth measured from the optical
 * axis's heading) for a click at focal-normalised (xn, yn), through the
 * single-coefficient radial lens model and a camera tilted by pitch/roll.
 *
 * Radial distortion corrects *both* axes: (x_c, y_c) = (xn, yn)·(1 + k₁r²).
 * The corrected ray is then rotated by roll ρ (an in-image-plane rotation)
 * and pitch φ (elevation of the optical axis), and its world azimuth read off:
 *
 *   x_r = x_c·cosρ − y_c·sinρ,   y_r = x_c·sinρ + y_c·cosρ
 *   azimuth = atan2( x_r,  cosφ + y_r·sinφ )
 *
 * The vertical component (elevation) is discarded — resection uses only the
 * horizontal bearing. At φ = ρ = 0 this collapses to atan(x_c), i.e. the
 * exact level-pinhole model the rest of the solve was built on.
 */
function observedAngle(xn: number, yn: number, k1: number, pitch = 0, roll = 0): number {
  const s = 1 + k1 * (xn * xn + yn * yn);
  const xc = xn * s;
  const yc = yn * s;
  if (pitch === 0 && roll === 0) return Math.atan(xc);
  const cr = Math.cos(roll);
  const sr = Math.sin(roll);
  const xr = xc * cr - yc * sr;
  const yr = xc * sr + yc * cr;
  return Math.atan2(xr, Math.cos(pitch) + yr * Math.sin(pitch));
}

/**
 * Invert the radial correction: find the (distorted) image xn whose
 * corrected value is `gTarget`, at the click's yn. Fixed-point converges in
 * a few steps for any plausible |k₁| (< 0.5).
 */
function distortedXn(gTarget: number, yn: number, k1: number): number {
  let xn = gTarget;
  for (let i = 0; i < 8; i++) xn = gTarget / (1 + k1 * (xn * xn + yn * yn));
  return xn;
}

/**
 * Invert {@link observedAngle} for the image xn: find the horizontal
 * normalised coordinate whose ray azimuth is `rel`, holding the vertical
 * click yn fixed. Used to project a solved bearing back to a "should be here"
 * pixel column. For a level camera this is the closed-form distortion inverse;
 * with tilt it Newton-refines from that seed (observedAngle is monotonic in
 * xn over the visible range).
 */
function azimuthToXn(rel: number, yn: number, k1: number, pitch = 0, roll = 0): number {
  const seed = distortedXn(Math.tan(rel), yn, k1);
  if (pitch === 0 && roll === 0) return seed;
  let xn = seed;
  for (let i = 0; i < 24; i++) {
    const f = wrapRad(observedAngle(xn, yn, k1, pitch, roll) - rel);
    if (Math.abs(f) < 1e-10) break;
    const h = 1e-4;
    const df = (observedAngle(xn + h, yn, k1, pitch, roll) - observedAngle(xn - h, yn, k1, pitch, roll)) / (2 * h);
    if (!isFinite(df) || Math.abs(df) < 1e-12) break;
    xn -= f / df;
  }
  return xn;
}

interface PairCircle {
  aId: string;
  bId: string;
  a: XY;
  b: XY;
  center: XY;
  radius: number;
  /** Signed clockwise angle (radians) the pair subtends at the camera. */
  delta: number;
}

/**
 * The inscribed-angle circle for a landmark pair: every position from which
 * the segment a→b subtends the signed clockwise angle `delta` lies on one arc
 * of this circle. Returns null for degenerate pairs (coincident landmarks or
 * near-zero separation angle, where the "circle" blows up to a line).
 */
function pairCircle(aId: string, bId: string, a: XY, b: XY, delta: number): PairCircle | null {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const d = Math.hypot(dx, dy);
  const theta = Math.abs(delta);
  if (d < 1 || theta < 0.2 * DEG || theta > Math.PI - 0.2 * DEG) return null;

  const radius = d / (2 * Math.sin(theta));
  const ux = dx / d;
  const uy = dy / d;
  // Normal pointing toward the camera side: right of a→b for positive
  // (clockwise) delta, left for negative.
  const nx = delta > 0 ? uy : -uy;
  const ny = delta > 0 ? -ux : ux;
  const h = radius * Math.cos(theta); // signed: centre flips sides past 90°
  return {
    aId,
    bId,
    a,
    b,
    center: { x: (a.x + b.x) / 2 + nx * h, y: (a.y + b.y) / 2 + ny * h },
    radius,
    delta,
  };
}

/** Signed clockwise angle at p from ray p→a to ray p→b. */
function subtendedAngle(p: XY, a: XY, b: XY): number {
  return wrapRad(bearingRad(p, b) - bearingRad(p, a));
}

/**
 * Sample the valid arc of a pair circle — the portion where the subtended
 * angle actually equals delta (the rest of the circle gives the supplementary
 * angle). Ends are trimmed slightly: at the landmarks themselves the angle is
 * undefined and the camera can't be inside a landmark anyway.
 */
function sampleValidArc(c: PairCircle, samples = 96): XY[] {
  const angA = Math.atan2(c.a.y - c.center.y, c.a.x - c.center.x);
  const angB = Math.atan2(c.b.y - c.center.y, c.b.x - c.center.x);
  const ccwSweep = (((angB - angA) % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);

  for (const dir of [1, -1] as const) {
    const sweep = dir === 1 ? ccwSweep : 2 * Math.PI - ccwSweep;
    if (sweep < 1e-6) continue;
    const midAng = angA + dir * (sweep / 2);
    const mid: XY = {
      x: c.center.x + c.radius * Math.cos(midAng),
      y: c.center.y + c.radius * Math.sin(midAng),
    };
    if (Math.abs(wrapRad(subtendedAngle(mid, c.a, c.b) - c.delta)) < 0.05) {
      const pts: XY[] = [];
      const trim = 0.02;
      for (let i = 0; i <= samples; i++) {
        const t = trim + (1 - 2 * trim) * (i / samples);
        const ang = angA + dir * sweep * t;
        pts.push({
          x: c.center.x + c.radius * Math.cos(ang),
          y: c.center.y + c.radius * Math.sin(ang),
        });
      }
      return pts;
    }
  }
  return [];
}

/** Intersect two circles; 0, 1 or 2 points. */
function circleIntersections(c1: PairCircle, c2: PairCircle): XY[] {
  const dx = c2.center.x - c1.center.x;
  const dy = c2.center.y - c1.center.y;
  const d = Math.hypot(dx, dy);
  if (d < 1e-9 || d > c1.radius + c2.radius || d < Math.abs(c1.radius - c2.radius)) return [];
  const a = (c1.radius * c1.radius - c2.radius * c2.radius + d * d) / (2 * d);
  const h2 = c1.radius * c1.radius - a * a;
  if (h2 < 0) return [];
  const h = Math.sqrt(h2);
  const mx = c1.center.x + (a * dx) / d;
  const my = c1.center.y + (a * dy) / d;
  if (h < 1e-9) return [{ x: mx, y: my }];
  return [
    { x: mx + (h * dy) / d, y: my - (h * dx) / d },
    { x: mx - (h * dy) / d, y: my + (h * dx) / d },
  ];
}

interface PlanePoint extends XY {
  id: string;
  obs: number; // relative horizontal viewing angle, radians
  yn: number; // focal-normalised vertical click offset (for the radial model)
  coord: Coordinate; // exact position — residuals use spherical bearings
}

/** Heading that best aligns predicted bearings with observations, radians. */
function bestHeading(camera: Coordinate, pts: PlanePoint[]): number {
  return circularMean(pts.map((q) => sphericalBearingRad(camera, q.coord) - q.obs));
}

const HUBER_T = 3 * DEG;

function objective(p: XY, pts: PlanePoint[], ref: Coordinate): number {
  const camera = toLatLng(p, ref);
  const heading = bestHeading(camera, pts);
  let sum = 0;
  for (const q of pts) {
    if (Math.hypot(q.x - p.x, q.y - p.y) < 1e-6) return Infinity;
    const e = Math.abs(wrapRad(sphericalBearingRad(camera, q.coord) - heading - q.obs));
    sum += e < HUBER_T ? e * e : 2 * HUBER_T * e - HUBER_T * HUBER_T;
  }
  return sum / pts.length;
}

/**
 * Damped Gauss–Newton refinement of the camera position. The heading is a
 * free additive parameter, so it's re-eliminated via the circular mean each
 * step and the Jacobian rows are mean-centred to project it out. Residuals
 * are exact spherical bearings; the Jacobian keeps the cheap flat-plane form
 * (it only steers convergence — the residuals define the fixed point).
 */
function refine(start: XY, pts: PlanePoint[], ref: Coordinate): XY {
  let p = { ...start };
  let lambda = 1e-3;
  let cost = objective(p, pts, ref);

  for (let iter = 0; iter < 40; iter++) {
    const camera = toLatLng(p, ref);
    const heading = bestHeading(camera, pts);
    const n = pts.length;
    const r: number[] = [];
    const jx: number[] = [];
    const jy: number[] = [];
    for (const q of pts) {
      const u = q.x - p.x;
      const v = q.y - p.y;
      const d2 = Math.max(u * u + v * v, 1e-6);
      r.push(wrapRad(sphericalBearingRad(camera, q.coord) - heading - q.obs));
      jx.push(-v / d2);
      jy.push(u / d2);
    }
    // Project out the heading direction (a constant shift of every residual).
    const mR = r.reduce((s, v) => s + v, 0) / n;
    const mX = jx.reduce((s, v) => s + v, 0) / n;
    const mY = jy.reduce((s, v) => s + v, 0) / n;
    let jtj11 = 0,
      jtj12 = 0,
      jtj22 = 0,
      jtr1 = 0,
      jtr2 = 0;
    for (let i = 0; i < n; i++) {
      const cx = jx[i] - mX;
      const cy = jy[i] - mY;
      const cr = r[i] - mR;
      jtj11 += cx * cx;
      jtj12 += cx * cy;
      jtj22 += cy * cy;
      jtr1 += cx * cr;
      jtr2 += cy * cr;
    }
    // Marquardt scaling: damp relative to the diagonal. The entries scale
    // as 1/distance², so a raw additive lambda would swamp them for far
    // landmark sets and stall the solve in tiny gradient steps.
    const a11 = jtj11 * (1 + lambda) + 1e-12;
    const a22 = jtj22 * (1 + lambda) + 1e-12;
    const det = a11 * a22 - jtj12 * jtj12;
    if (!isFinite(det) || Math.abs(det) < 1e-30) break;
    const stepX = -(a22 * jtr1 - jtj12 * jtr2) / det;
    const stepY = -(-jtj12 * jtr1 + a11 * jtr2) / det;

    const candidate = { x: p.x + stepX, y: p.y + stepY };
    const candidateCost = objective(candidate, pts, ref);
    if (candidateCost < cost) {
      p = candidate;
      cost = candidateCost;
      lambda = Math.max(lambda / 3, 1e-9);
      if (Math.hypot(stepX, stepY) < 0.01) break;
    } else {
      lambda *= 8;
      if (lambda > 1e6) break;
    }
  }
  return p;
}

/**
 * 1-sigma position uncertainty (metres) from the bearing-noise level
 * propagated through the (heading-eliminated) solve geometry.
 */
function positionUncertainty(p: XY, pts: PlanePoint[], sigmaRad: number): number | null {
  const n = pts.length;
  const jx: number[] = [];
  const jy: number[] = [];
  for (const q of pts) {
    const u = q.x - p.x;
    const v = q.y - p.y;
    const d2 = Math.max(u * u + v * v, 1e-6);
    jx.push(-v / d2);
    jy.push(u / d2);
  }
  const mX = jx.reduce((s, v) => s + v, 0) / n;
  const mY = jy.reduce((s, v) => s + v, 0) / n;
  let jtj11 = 0,
    jtj12 = 0,
    jtj22 = 0;
  for (let i = 0; i < n; i++) {
    const cx = jx[i] - mX;
    const cy = jy[i] - mY;
    jtj11 += cx * cx;
    jtj12 += cx * cy;
    jtj22 += cy * cy;
  }
  const det = jtj11 * jtj22 - jtj12 * jtj12;
  if (!isFinite(det) || det < 1e-24) return null;
  // trace of sigma² (JᵀJ)⁻¹
  const varSum = (sigmaRad * sigmaRad * (jtj11 + jtj22)) / det;
  if (!isFinite(varSum) || varSum < 0) return null;
  return Math.sqrt(varSum);
}

export interface FovCalibration {
  /** Best-fit horizontal FOV, degrees. */
  hfovDeg: number;
  /** 1-sigma uncertainty on that FOV, degrees. */
  sigmaHfovDeg: number;
  /** Bearing RMS with the input FOV held fixed vs. with the FOV co-fitted. */
  rmsBeforeDeg: number;
  rmsAfterDeg: number;
  /** How far the camera moves when the FOV is co-fitted, metres. */
  cameraShiftM: number;
  /** Best-fit radial distortion k₁ — only when fitDistortion ran (≥6 landmarks). */
  k1?: number;
  sigmaK1?: number;
  /** Best-fit optical centre — only when fitPrincipal ran (≥6 landmarks). */
  principalXPx?: number;
  sigmaPrincipalPx?: number;
}

/**
 * Should a co-fitted FOV be adopted automatically (the "Auto" FOV mode)?
 *
 * The reported 1σ on the FOV can be large for very distant scenes — a fixed
 * click-noise floor (≈0.15°) leverages into degrees of FOV uncertainty at tens
 * of kilometres — even when the fit is, for the actual clicks, exact. So a
 * purely absolute σ test wrongly rejects well-determined far scenes. Trust the
 * fit when EITHER the FOV is tightly pinned (small relative σ) OR co-fitting
 * clearly cuts the residual on geometry that isn't near-degenerate.
 *
 * Clustered / single-depth landmarks fail both arms: their σ blows up
 * (near-duplicate Jacobian rows → near-singular normal matrix), and the wrong
 * FOV already fit them, so there's no residual to recover.
 */
export function fovFitIsTrustworthy(cal: FovCalibration, currentFovDeg: number): boolean {
  if (!(currentFovDeg > 0)) return false;
  const relSigma = cal.sigmaHfovDeg / currentFovDeg;
  if (relSigma < 0.08) return true; // tightly determined
  const drop = cal.rmsBeforeDeg - cal.rmsAfterDeg;
  // A clear, data-driven improvement on non-degenerate geometry.
  return relSigma < 0.5 && drop > 0.02 && cal.rmsAfterDeg < cal.rmsBeforeDeg * 0.6;
}

export interface CalibrateOptions {
  /**
   * Also co-fit the radial lens-distortion coefficient k₁. Needs ≥6
   * landmarks (5 parameters incl. heading); silently falls back to the
   * FOV-only fit below that. Distortion keys off frame position (edge vs
   * centre, ∝ offset³) while FOV keys off a linear angle scale, so the two
   * separate when clicks span the frame — and as with the FOV, clustered
   * clicks simply surface as a large sigmaK1 for the caller to reject.
   */
  fitDistortion?: boolean;
  /**
   * Also co-fit the horizontal optical centre (principal point) — the
   * unknown when a photo was cropped off-centre without recorded crop
   * metadata. Needs ≥6 landmarks (≥7 together with fitDistortion). A centre
   * shift looks locally like a heading change, so it only separates when the
   * clicks span enough of the frame for the atan nonlinearity to bite —
   * clustered clicks surface as a huge sigmaPrincipalPx to reject.
   */
  fitPrincipal?: boolean;
  /**
   * The input FOV is a guess, not a measurement (Auto with nothing set):
   * let the fit range over every plausible lens, `WIDE_FOV_RANGE_DEG`,
   * instead of the default ×0.5–×2 focal-length window. Hitting either end
   * still counts as a runaway and is rejected.
   */
  wide?: boolean;
}

/** Narrowest / widest FOV a `wide` calibration may land on (super-tele … ultra-wide). */
export const WIDE_FOV_RANGE_DEG: readonly [number, number] = [2, 150];

/**
 * Co-fit the FOV with the camera position (heading still eliminated
 * analytically) and report how well the landmark geometry determines it.
 *
 * A wrong FOV has a telltale signature: the solver compensates by sliding
 * the camera along the view axis, which keeps nearby landmarks fitting well
 * and dumps the error on landmarks at very different distances. Co-fitting
 * resolves that — but ONLY when the landmarks span diverse bearings and
 * depths. Clustered landmarks produce near-duplicate Jacobian rows, so they
 * carry almost no FOV information; that shows up here as a large
 * `sigmaHfovDeg`, which callers must use to reject unsupported calibrations
 * rather than overfitting to redundant landmarks.
 *
 * Needs ≥4 landmarks (3 already fit exactly with the FOV fixed).
 */
export function calibrateFov(input: PinpointSolveInput, options?: CalibrateOptions): FovCalibration | null {
  const { observations, hfovDeg, imageWidthPx } = input;
  if (observations.length < 4) return null;
  const base = solvePinpoint(input);
  if (base.status !== 'solved') return null;
  const withK1 = options?.fitDistortion === true && observations.length >= 6;
  const withCx = options?.fitPrincipal === true && observations.length >= (withK1 ? 7 : 6);

  const cx0 = input.principalXPx ?? imageWidthPx / 2;
  const cyHalf = input.principalYPx ?? (input.imageHeightPx !== undefined ? input.imageHeightPx / 2 : undefined);
  const f0 = hfovToFocalPx(hfovDeg, imageWidthPx);
  const pitch = (input.pitchDeg ?? 0) * DEG;
  const roll = (input.rollDeg ?? 0) * DEG;
  const ref: Coordinate = {
    lat: observations.reduce((sum, o) => sum + o.coord.lat, 0) / observations.length,
    lng: observations.reduce((sum, o) => sum + o.coord.lng, 0) / observations.length,
  };
  const pts = observations.map((o) => ({
    ...toXY(o.coord, ref),
    px: o.px,
    ty: o.py !== undefined && cyHalf !== undefined ? o.py - cyHalf : 0,
    coord: o.coord,
  }));
  const n = pts.length;
  // Parameters: x, y (metres), s (focal scale — s = 1 is the input FOV,
  // s > 1 means the true FOV is narrower), optionally k₁ and/or the
  // horizontal optical centre.
  const idxK1 = withK1 ? 3 : -1;
  const idxCx = withCx ? 3 + (withK1 ? 1 : 0) : -1;
  const nParams = 3 + (withK1 ? 1 : 0) + (withCx ? 1 : 0);

  const obsOf = (q: (typeof pts)[0], s: number, k1: number, cxP: number) => observedAngle((q.px - cxP) / (s * f0), q.ty / (s * f0), k1, pitch, roll);
  const headingFor = (p: XY, s: number, k1: number, cxP: number) => {
    const camera = toLatLng(p, ref);
    return circularMean(pts.map((q) => sphericalBearingRad(camera, q.coord) - obsOf(q, s, k1, cxP)));
  };
  const sseOf = (p: XY, s: number, k1: number, cxP: number) => {
    const camera = toLatLng(p, ref);
    const h = headingFor(p, s, k1, cxP);
    let sum = 0;
    for (const q of pts) {
      if (Math.hypot(q.x - p.x, q.y - p.y) < 1e-6) return Infinity;
      const e = wrapRad(sphericalBearingRad(camera, q.coord) - h - obsOf(q, s, k1, cxP));
      sum += e * e;
    }
    return sum;
  };

  const buildSystem = (p: XY, s: number, k1: number, cxP: number) => {
    const camera = toLatLng(p, ref);
    const h = headingFor(p, s, k1, cxP);
    const r: number[] = [];
    const cols: number[][] = Array.from({ length: nParams }, () => []);
    for (const q of pts) {
      const u = q.x - p.x;
      const v = q.y - p.y;
      const d2 = Math.max(u * u + v * v, 1e-6);
      const xn = (q.px - cxP) / (s * f0);
      const yn = q.ty / (s * f0);
      const r2 = xn * xn + yn * yn;
      const g = xn * (1 + k1 * r2);
      const oneG2 = 1 + g * g;
      r.push(wrapRad(sphericalBearingRad(camera, q.coord) - h - obsOf(q, s, k1, cxP)));
      cols[0].push(-v / d2);
      cols[1].push(u / d2);
      // ∂obs/∂s = −(g + 2·k₁·xn·r²) / (s·(1+g²)); residual gets the − of it.
      cols[2].push((g + 2 * k1 * xn * r2) / (s * oneG2));
      if (withK1) cols[idxK1].push(-(xn * r2) / oneG2);
      // ∂obs/∂cx = −(1 + k₁(3xn²+yn²)) / (s·f₀·(1+g²)); residual gets the −.
      if (withCx) cols[idxCx].push((1 + k1 * (3 * xn * xn + yn * yn)) / (s * f0 * oneG2));
    }
    // Project out the heading (a constant shift of every residual).
    for (const arr of [r, ...cols]) {
      const mean = arr.reduce((a, b) => a + b, 0) / n;
      for (let i = 0; i < n; i++) arr[i] -= mean;
    }
    const dot = (a: number[], b: number[]) => a.reduce((acc, v, i) => acc + v * b[i], 0);
    const A = cols.map((ci) => cols.map((cj) => dot(ci, cj)));
    const b = cols.map((ci) => dot(ci, r));
    return { A, b };
  };

  // Levenberg–Marquardt with diagonal scaling (parameters mix metres,
  // dimensionless scales and pixels, so damp relative to each diagonal entry).
  let p: XY = toXY(base.camera, ref);
  let s = 1;
  // Focal-scale bounds: ×0.5–×2 around a measured FOV, or the whole lens
  // range for a guessed one (s > 1 = narrower than the input).
  const scaleFor = (fovDeg: number) => Math.tan((hfovDeg * DEG) / 2) / Math.tan((fovDeg * DEG) / 2);
  const [sMin, sMax] = options?.wide ? [scaleFor(WIDE_FOV_RANGE_DEG[1]), scaleFor(WIDE_FOV_RANGE_DEG[0])] : [0.5, 2];
  let k1 = input.distortionK1 ?? 0; // held fixed unless withK1
  let cxP = cx0; // held fixed unless withCx
  const cxLimit = imageWidthPx * 0.35;
  let lambda = 1e-3;
  let cost = sseOf(p, s, k1, cxP);
  for (let iter = 0; iter < 100; iter++) {
    const { A, b } = buildSystem(p, s, k1, cxP);
    const M = A.map((row, i) => row.map((val, j) => (i === j ? val * (1 + lambda) + 1e-12 : val)));
    const step = solveLin(
      M,
      b.map((v) => -v),
    );
    if (!step) break;
    const candP = { x: p.x + step[0], y: p.y + step[1] };
    const candS = Math.min(sMax, Math.max(sMin, s + step[2]));
    const candK1 = withK1 ? Math.min(0.5, Math.max(-0.5, k1 + step[idxK1])) : k1;
    const candCx = withCx ? Math.min(cx0 + cxLimit, Math.max(cx0 - cxLimit, cxP + step[idxCx])) : cxP;
    const candCost = sseOf(candP, candS, candK1, candCx);
    if (candCost < cost) {
      p = candP;
      s = candS;
      k1 = candK1;
      cxP = candCx;
      cost = candCost;
      lambda = Math.max(lambda / 3, 1e-9);
      if (
        Math.hypot(step[0], step[1]) < 0.01 &&
        Math.abs(step[2]) < 1e-6 &&
        (!withK1 || Math.abs(step[idxK1]) < 1e-6) &&
        (!withCx || Math.abs(step[idxCx]) < 0.05)
      ) {
        break;
      }
    } else {
      lambda *= 8;
      if (lambda > 1e7) break;
    }
  }
  // Hitting a clamp means the "calibration" ran away — reject it.
  if (s <= sMin * 1.002 || s >= sMax * 0.9995) return null;
  if (withK1 && Math.abs(k1) >= 0.499) return null;
  if (withCx && Math.abs(cxP - cx0) >= cxLimit * 0.999) return null;

  // Uncertainties from the unscaled normal matrix: Var(θᵢ) = σ² · [A⁻¹]ᵢᵢ,
  // where [A⁻¹]ᵢᵢ is read off by solving A·x = eᵢ.
  const { A } = buildSystem(p, s, k1, cxP);
  const invDiag = (i: number): number | null => {
    const e = Array.from({ length: nParams }, (_, j) => (j === i ? 1 : 0));
    const x = solveLin(
      A.map((row) => [...row]),
      e,
    );
    return x && isFinite(x[i]) && x[i] >= 0 ? x[i] : null;
  };
  const invSS = invDiag(2);
  if (invSS === null) return null;
  // Heading is an extra eliminated parameter; with zero redundancy fall back
  // to the ~0.15° click-noise floor rather than claiming a perfect fit.
  const dof = n - (nParams + 1);
  const noiseFloor = 0.15 * DEG;
  const sigma2 = Math.max(dof > 0 ? cost / dof : 0, noiseFloor * noiseFloor);
  const sigmaS = Math.sqrt(sigma2 * invSS);

  const hfovOf = (scale: number) => (2 * Math.atan(imageWidthPx / (2 * Math.max(scale, 0.01) * f0))) / DEG;
  const sigmaHfovDeg = Math.abs(hfovOf(s + sigmaS) - hfovOf(Math.max(s - sigmaS, 0.01))) / 2;

  const result: FovCalibration = {
    hfovDeg: hfovOf(s),
    sigmaHfovDeg,
    rmsBeforeDeg: base.rmsDeg,
    rmsAfterDeg: Math.sqrt(cost / n) / DEG,
    cameraShiftM: Math.hypot(p.x - toXY(base.camera, ref).x, p.y - toXY(base.camera, ref).y),
  };
  if (withK1) {
    const invKK = invDiag(idxK1);
    if (invKK !== null) {
      result.k1 = k1;
      result.sigmaK1 = Math.sqrt(sigma2 * invKK);
    }
  }
  if (withCx) {
    const invCC = invDiag(idxCx);
    if (invCC !== null) {
      result.principalXPx = cxP;
      result.sigmaPrincipalPx = Math.sqrt(sigma2 * invCC);
    }
  }
  return result;
}

/** Gaussian elimination with partial pivoting; null when singular. */
function solveLin(M: number[][], b: number[]): number[] | null {
  const size = b.length;
  const a = M.map((row, i) => [...row, b[i]]);
  for (let col = 0; col < size; col++) {
    let pivot = col;
    for (let row = col + 1; row < size; row++) {
      if (Math.abs(a[row][col]) > Math.abs(a[pivot][col])) pivot = row;
    }
    if (Math.abs(a[pivot][col]) < 1e-30) return null;
    [a[col], a[pivot]] = [a[pivot], a[col]];
    for (let row = col + 1; row < size; row++) {
      const factor = a[row][col] / a[col][col];
      for (let k = col; k <= size; k++) a[row][k] -= factor * a[col][k];
    }
  }
  const x = new Array<number>(size).fill(0);
  for (let row = size - 1; row >= 0; row--) {
    let sum = a[row][size];
    for (let k = row + 1; k < size; k++) sum -= a[row][k] * x[k];
    x[row] = sum / a[row][row];
  }
  return x.every(isFinite) ? x : null;
}

/** Two-sided z-score for the search-cone confidence level (80%). */
const CONE_Z = 1.282;
/** Human-readable confidence matching CONE_Z — keep the two in sync. */
export const CONE_CONFIDENCE = '80%';

export interface LandmarkCone {
  /** Predicted true bearing of the new sight line, degrees. */
  bearingDeg: number;
  /** 80% angular half-width of the cone at long range, degrees. */
  halfAngleDeg: number;
  /** Closed lat/lng ring of the 80% search region, out to lengthM. */
  polygon: Coordinate[];
  lengthM: number;
  /** Narrowest 80% half-width along the region, metres (the "waist"). */
  waistM: number;
}

/**
 * Where should a landmark clicked at `pixel` be on the map, given a solved
 * camera? The pixel gives a bearing (heading + atan(offset/f)); the error of
 * predicting the landmark's position at distance d along it is
 *
 *   lateral(d) = n·δcamera + d·(δheading + δclick)
 *
 * where n is the across-ray direction. Rather than treating those as
 * independent, this propagates the solve's FULL (x, y, heading) covariance —
 * crucially including the strong anti-correlation between position and
 * heading (the fit's soft mode is "slide sideways + rotate to keep the
 * existing landmarks lined up"). Treated independently these double-count
 * and fatten the region ~3×; with the covariance they largely cancel at
 * scene-typical distances, which is why relative positions stay right even
 * when the absolute fix is metres off. The resulting 80% region
 *
 *   w(d) = 1.282·√( Var⊥ + 2d·Cov(⊥,h) + d²·(Var_h + σ_click²) )
 *
 * has a waist near the existing landmarks' range and opens beyond it with a
 * slope set by the heading variance plus this click's own noise (residual
 * RMS floored at ~0.15°, plus the FOV-scale lever arm for clicks far from
 * the landmarks' mean frame position).
 */
export function predictLandmarkCone(
  input: PinpointSolveInput,
  solution: Extract<PinpointSolution, { status: 'solved' }>,
  pixel: { x: number; y?: number },
  options?: {
    /** Relative 1σ FOV-scale error (σ_hfov / hfov); default 1% uncalibrated. */
    fovScaleSigma?: number;
    /**
     * How far the cone reaches, metres. Defaults to 1.5× the farthest
     * existing landmark; clamped to [500 m, 200 km].
     */
    lengthM?: number;
  },
): LandmarkCone | null {
  const { observations, hfovDeg, imageWidthPx } = input;
  if (!(hfovDeg > 0 && hfovDeg < 170) || !(imageWidthPx > 0) || observations.length === 0) {
    return null;
  }
  const cx = input.principalXPx ?? imageWidthPx / 2;
  const cy = input.principalYPx ?? (input.imageHeightPx !== undefined ? input.imageHeightPx / 2 : undefined);
  const fpx = hfovToFocalPx(hfovDeg, imageWidthPx);
  const k1 = input.distortionK1 ?? 0;
  const pitch = (input.pitchDeg ?? 0) * DEG;
  const roll = (input.rollDeg ?? 0) * DEG;

  const yn = pixel.y !== undefined && cy !== undefined ? (pixel.y - cy) / fpx : 0;
  const obsNew = observedAngle((pixel.x - cx) / fpx, yn, k1, pitch, roll);
  if (Math.abs(obsNew) > 85 * DEG) return null;

  const n = observations.length;
  const meanObs =
    observations.reduce((sum, o) => {
      const oyn = o.py !== undefined && cy !== undefined ? (o.py - cy) / fpx : 0;
      return sum + observedAngle((o.px - cx) / fpx, oyn, k1, pitch, roll);
    }, 0) / n;

  const sigmaRes = Math.max(solution.rmsDeg, 0.15) * DEG;
  const fovScaleSigma = options?.fovScaleSigma ?? 0.01;
  // This click's own angular noise (independent of the solve).
  const varClick = sigmaRes * sigmaRes + ((obsNew - meanObs) * fovScaleSigma) ** 2;

  // Full (x, y, heading) covariance of the solve, from the normal matrix of
  // r_k = bearing_k(x,y) − h − obs_k. The off-diagonal position↔heading
  // terms carry the cancellation.
  const ref: Coordinate = {
    lat: observations.reduce((sum, o) => sum + o.coord.lat, 0) / n,
    lng: observations.reduce((sum, o) => sum + o.coord.lng, 0) / n,
  };
  const cam = toXY(solution.camera, ref);
  const A = [
    [0, 0, 0],
    [0, 0, 0],
    [0, 0, 0],
  ];
  for (const o of observations) {
    const q = toXY(o.coord, ref);
    const u = q.x - cam.x;
    const v = q.y - cam.y;
    const d2 = Math.max(u * u + v * v, 1e-6);
    const g = [-v / d2, u / d2, -1];
    for (let i = 0; i < 3; i++) {
      for (let j = 0; j < 3; j++) A[i][j] += g[i] * g[j];
    }
  }
  const inv: number[][] = [];
  for (let i = 0; i < 3; i++) {
    const col = solveLin(
      A.map((row) => [...row]),
      [i === 0 ? 1 : 0, i === 1 ? 1 : 0, i === 2 ? 1 : 0],
    );
    if (!col) return null;
    inv.push(col);
  }
  const C = (i: number, j: number) => sigmaRes * sigmaRes * inv[j][i];

  const bearing = solution.headingDeg * DEG + obsNew;
  // Across-ray direction: lateral error = n·δcamera + d·(δheading + δclick).
  const nAcross = { x: Math.cos(bearing), y: -Math.sin(bearing) };
  const varPerp = nAcross.x * nAcross.x * C(0, 0) + 2 * nAcross.x * nAcross.y * C(0, 1) + nAcross.y * nAcross.y * C(1, 1);
  const covPerpHeading = nAcross.x * C(0, 2) + nAcross.y * C(1, 2);
  const varHeading = C(2, 2);

  const lateral = (d: number) => CONE_Z * Math.sqrt(Math.max(varPerp + 2 * d * covPerpHeading + d * d * (varHeading + varClick), 0));

  const maxDist = Math.max(...solution.residuals.map((r) => r.distanceM));
  const autoLengthM = Math.max(maxDist * 1.5, 2000);
  const lengthM = Math.min(Math.max(options?.lengthM ?? autoLengthM, 500), 200_000);

  return {
    bearingDeg: (((bearing / DEG) % 360) + 360) % 360,
    halfAngleDeg: (CONE_Z * Math.sqrt(varHeading + varClick)) / DEG,
    lengthM,
    ...rayRegion(solution.camera, bearing, lateral, lengthM),
  };
}

/** Closed ring of everything within `halfWidth(d)` metres of a ray, out to `lengthM`. */
function rayRegion(origin: Coordinate, bearing: number, halfWidth: (d: number) => number, lengthM: number): { polygon: Coordinate[]; waistM: number } {
  const steps = 24;
  const leftEdge: Coordinate[] = [];
  const rightEdge: Coordinate[] = [];
  let waistM = Infinity;
  for (let i = 0; i <= steps; i++) {
    const d = (lengthM * i) / steps;
    const w = Math.max(halfWidth(d), 1);
    waistM = Math.min(waistM, w);
    const center = destinationOf(origin, bearing, d);
    leftEdge.push(destinationOf(center, bearing - Math.PI / 2, w));
    rightEdge.push(destinationOf(center, bearing + Math.PI / 2, w));
  }
  return { polygon: [...leftEdge, ...rightEdge.reverse(), leftEdge[0]], waistM };
}

// ── A starting guess from the photo's own GPS + compass ─────────────────────

/**
 * The pose the photo's metadata claims: where its GPS put it and which way
 * the phone's compass said it pointed (EXIF GPSImgDirection). Pinpoint only
 * draws this as a rough guide on the map until 3 landmarks pin the real pose
 * down — it is never an input to the solve, and never a yardstick for it
 * (the tags can be stale, from another device, or simply wrong).
 */
export interface CompassPose {
  camera: Coordinate;
  /** Compass heading of the optical axis, degrees clockwise from north. */
  headingDeg: number;
  /** 1σ heading error, degrees. */
  sigmaHeadingDeg: number;
  /** 1σ position error, metres. */
  sigmaPositionM: number;
  /** Measured against magnetic north — the local declination isn't corrected. */
  magnetic: boolean;
}

/**
 * Phone compasses are typically 5–15° off (worse uncalibrated or near steel),
 * so 10° at 1σ; a magnetic-north heading also carries the uncorrected local
 * declination, up to ~15° where people live.
 */
const COMPASS_SIGMA_DEG = 10;
const DECLINATION_SIGMA_DEG = 10;
/** When the photo doesn't record its GPS accuracy (GPSHPositioningError). */
const DEFAULT_GPS_SIGMA_M = 15;

export function compassPose(meta: {
  gps?: Coordinate;
  gpsImgDirectionDeg?: number;
  gpsImgDirectionRef?: string;
  gpsPositionErrorM?: number;
}): CompassPose | null {
  const heading = meta.gpsImgDirectionDeg;
  if (!meta.gps || heading === undefined || !(heading >= 0 && heading <= 360)) return null;
  const magnetic = meta.gpsImgDirectionRef === 'M';
  return {
    camera: meta.gps,
    headingDeg: heading % 360,
    sigmaHeadingDeg: magnetic ? Math.hypot(COMPASS_SIGMA_DEG, DECLINATION_SIGMA_DEG) : COMPASS_SIGMA_DEG,
    sigmaPositionM: meta.gpsPositionErrorM !== undefined && meta.gpsPositionErrorM > 0 ? meta.gpsPositionErrorM : DEFAULT_GPS_SIGMA_M,
    magnetic,
  };
}

export interface CompassView {
  /** The view wedge, widened on both sides by the 80% heading error. */
  wedge: Coordinate[];
  /** That 80% heading error, degrees either side. */
  spreadDeg: number;
  /** How far the wedge (and its search cones) reach, metres. */
  reachM: number;
}

/**
 * Where the photo could be looking, by its own compass: the FOV wedge from
 * the GPS position, widened by the compass error so the true view lies inside
 * it at the stated confidence. Reaches `viewDepthM` when set, else 1.5× the
 * farthest landmark already on the map (5 km before there are any).
 */
export function compassView(pose: CompassPose, hfovDeg: number, opts: { viewDepthM?: number; placed?: Coordinate[] } = {}): CompassView | null {
  if (!(hfovDeg > 0 && hfovDeg < 180)) return null;
  const farthest = Math.max(0, ...(opts.placed ?? []).map((c) => haversineM(pose.camera, c)));
  const auto = farthest > 0 ? Math.max(farthest * 1.5, 2000) : 5000;
  const reachM = Math.min(Math.max(opts.viewDepthM ?? auto, 500), 200_000);
  const spreadDeg = CONE_Z * pose.sigmaHeadingDeg;
  const half = Math.min((hfovDeg / 2 + spreadDeg) * DEG, Math.PI); // never wraps past a full circle
  const heading = pose.headingDeg * DEG;
  const wedge: Coordinate[] = [pose.camera];
  for (let i = 0; i <= 48; i++) wedge.push(destinationOf(pose.camera, heading - half + (2 * half * i) / 48, reachM));
  wedge.push(pose.camera);
  return { wedge, spreadDeg, reachM };
}

/**
 * `predictLandmarkCone` for the compass guess: the clicked pixel's bearing
 * from the photo's GPS position. With nothing solved there's no covariance to
 * propagate — the GPS and compass errors are independent, so
 *
 *   w(d) = 1.282·√( σ_gps² + d²·(σ_compass² + σ_click²) )
 *
 * and the compass term dominates: a wide cone, but one to start looking in.
 */
export function compassLandmarkCone(
  pose: CompassPose,
  input: Omit<PinpointSolveInput, 'observations' | 'viewDepthM'>,
  pixel: { x: number; y?: number },
  lengthM: number,
): LandmarkCone | null {
  const { hfovDeg, imageWidthPx } = input;
  if (!(hfovDeg > 0 && hfovDeg < 170) || !(imageWidthPx > 0)) return null;
  const cx = input.principalXPx ?? imageWidthPx / 2;
  const cy = input.principalYPx ?? (input.imageHeightPx !== undefined ? input.imageHeightPx / 2 : undefined);
  const fpx = hfovToFocalPx(hfovDeg, imageWidthPx);
  const yn = pixel.y !== undefined && cy !== undefined ? (pixel.y - cy) / fpx : 0;
  const obs = observedAngle((pixel.x - cx) / fpx, yn, input.distortionK1 ?? 0, (input.pitchDeg ?? 0) * DEG, (input.rollDeg ?? 0) * DEG);
  if (Math.abs(obs) > 85 * DEG) return null;

  const bearing = pose.headingDeg * DEG + obs;
  // Click noise plus a few % of FOV-scale error, which grows toward the edges.
  const varAngle = (pose.sigmaHeadingDeg * DEG) ** 2 + (0.15 * DEG) ** 2 + (obs * 0.03) ** 2;
  const varPos = pose.sigmaPositionM ** 2;
  const reach = Math.min(Math.max(lengthM, 500), 200_000);
  return {
    bearingDeg: (((bearing / DEG) % 360) + 360) % 360,
    halfAngleDeg: (CONE_Z * Math.sqrt(varAngle)) / DEG,
    lengthM: reach,
    ...rayRegion(pose.camera, bearing, (d) => CONE_Z * Math.sqrt(varPos + d * d * varAngle), reach),
  };
}

export interface PinpointExplanation {
  hfovDeg: number;
  /** Focal length in pixels: imageWidth / (2·tan(hfov/2)). */
  focalPx: number;
  principalXPx: number;
  k1: number;
  /** Camera pitch used, degrees (0 = level). */
  pitchDeg: number;
  /** Camera roll used, degrees (0 = level). */
  rollDeg: number;
  /** Per-landmark: pixel offset from centre → relative viewing angle. */
  observations: Array<{
    id: string;
    px: number;
    offsetPx: number;
    obsDeg: number;
  }>;
  /**
   * Consecutive-pair constraints (sorted by viewing angle, matching the
   * solve): the angular separation is heading-independent, so each pair pins
   * the camera to an inscribed-angle arc of radius chord / (2·sin δ).
   */
  pairs: Array<{
    aId: string;
    bId: string;
    separationDeg: number;
    chordM: number;
    /** Null when the pair is degenerate (near-zero separation). */
    arcRadiusM: number | null;
  }>;
}

/**
 * The solve's working, as checkable numbers — pixel→angle conversions and
 * the pair-arc constraints — for the "show me the maths" view. Uses exactly
 * the same formulas as solvePinpoint.
 */
export function explainPinpoint(input: PinpointSolveInput): PinpointExplanation | null {
  const { observations, hfovDeg, imageWidthPx } = input;
  if (!(hfovDeg > 0 && hfovDeg < 170) || !(imageWidthPx > 0) || observations.length === 0) {
    return null;
  }
  const cx = input.principalXPx ?? imageWidthPx / 2;
  const cy = input.principalYPx ?? (input.imageHeightPx !== undefined ? input.imageHeightPx / 2 : undefined);
  const fpx = hfovToFocalPx(hfovDeg, imageWidthPx);
  const k1 = input.distortionK1 ?? 0;
  const pitch = (input.pitchDeg ?? 0) * DEG;
  const roll = (input.rollDeg ?? 0) * DEG;

  const obs = observations
    .map((o) => {
      const yn = o.py !== undefined && cy !== undefined ? (o.py - cy) / fpx : 0;
      return {
        id: o.id,
        px: o.px,
        offsetPx: o.px - cx,
        obsDeg: observedAngle((o.px - cx) / fpx, yn, k1, pitch, roll) / DEG,
        coord: o.coord,
      };
    })
    .sort((a, b) => a.obsDeg - b.obsDeg);

  const pairs: PinpointExplanation['pairs'] = [];
  for (let i = 0; i < obs.length - 1; i++) {
    const a = obs[i];
    const b = obs[i + 1];
    const separationDeg = b.obsDeg - a.obsDeg;
    const chordM = haversineM(a.coord, b.coord);
    const degenerate = chordM < 1 || Math.abs(separationDeg) < 0.2 || Math.abs(separationDeg) > 179.8;
    pairs.push({
      aId: a.id,
      bId: b.id,
      separationDeg,
      chordM,
      arcRadiusM: degenerate ? null : chordM / (2 * Math.sin(Math.abs(separationDeg) * DEG)),
    });
  }

  return {
    hfovDeg,
    focalPx: fpx,
    principalXPx: cx,
    k1,
    pitchDeg: pitch / DEG,
    rollDeg: roll / DEG,
    observations: obs.map(({ coord: _coord, ...rest }) => rest),
    pairs,
  };
}

export function solvePinpoint(input: PinpointSolveInput): PinpointSolution {
  const { observations, hfovDeg, imageWidthPx } = input;
  if (!(hfovDeg > 0 && hfovDeg < 170) || !(imageWidthPx > 0)) {
    return { status: 'insufficient', validCount: 0 };
  }
  if (observations.length < 2) {
    return { status: 'insufficient', validCount: observations.length };
  }

  const cx = input.principalXPx ?? imageWidthPx / 2;
  const cy = input.principalYPx ?? (input.imageHeightPx !== undefined ? input.imageHeightPx / 2 : undefined);
  const fpx = hfovToFocalPx(hfovDeg, imageWidthPx);
  const k1 = input.distortionK1 ?? 0;
  const pitch = (input.pitchDeg ?? 0) * DEG;
  const roll = (input.rollDeg ?? 0) * DEG;
  const ref: Coordinate = {
    lat: observations.reduce((s, o) => s + o.coord.lat, 0) / observations.length,
    lng: observations.reduce((s, o) => s + o.coord.lng, 0) / observations.length,
  };

  // Sort by viewing angle so consecutive pairs are visual neighbours — their
  // arcs share a landmark, which makes the intersections clean.
  const pts: PlanePoint[] = observations
    .map((o) => {
      const yn = o.py !== undefined && cy !== undefined ? (o.py - cy) / fpx : 0;
      return {
        id: o.id,
        ...toXY(o.coord, ref),
        obs: observedAngle((o.px - cx) / fpx, yn, k1, pitch, roll),
        yn,
        coord: o.coord,
      };
    })
    .sort((a, b) => a.obs - b.obs);

  const circles: PairCircle[] = [];
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i];
    const b = pts[i + 1];
    const c = pairCircle(a.id, b.id, a, b, wrapRad(b.obs - a.obs));
    if (c) circles.push(c);
  }

  const arcToLatLng = (c: PairCircle): PairArc => ({
    a: c.aId,
    b: c.bId,
    path: sampleValidArc(c).map((p) => toLatLng(p, ref)),
  });

  if (pts.length === 2) {
    if (circles.length === 0) return { status: 'insufficient', validCount: 2 };
    return { status: 'locus', arc: arcToLatLng(circles[0]) };
  }

  // Analytic candidates: intersections of every pair of arcs. Spurious
  // intersections (the shared landmark, or the wrong branch) are eliminated
  // by scoring — the true camera position is a near-zero of the objective.
  const candidates: XY[] = [];
  for (let i = 0; i < circles.length; i++) {
    for (let j = i + 1; j < circles.length; j++) {
      for (const p of circleIntersections(circles[i], circles[j])) {
        if (pts.some((q) => Math.hypot(q.x - p.x, q.y - p.y) < 1)) continue;
        candidates.push(p);
      }
    }
  }
  // Fallback seeds for degenerate geometry (e.g. arcs that barely miss each
  // other from click noise): a deterministic ring around the landmarks.
  if (candidates.length === 0) {
    const spread = Math.max(...pts.map((q) => Math.hypot(q.x, q.y)), 500);
    for (let k = 0; k < 16; k++) {
      const a = (2 * Math.PI * k) / 16;
      candidates.push({ x: Math.cos(a) * spread * 2, y: Math.sin(a) * spread * 2 });
    }
  }

  let best = candidates[0];
  let bestCost = objective(best, pts, ref);
  for (const cand of candidates.slice(1)) {
    const cost = objective(cand, pts, ref);
    if (cost < bestCost) {
      best = cand;
      bestCost = cost;
    }
  }

  const cam = refine(best, pts, ref);
  const camera = toLatLng(cam, ref);
  const heading = bestHeading(camera, pts);
  const residuals: PinpointResidual[] = pts.map((q) => {
    const b = sphericalBearingRad(camera, q.coord);
    const rel = wrapRad(b - heading);
    return {
      id: q.id,
      errorDeg: wrapRad(b - heading - q.obs) / DEG,
      bearingDeg: (((b / DEG) % 360) + 360) % 360,
      distanceM: haversineM(camera, q.coord),
      predictedPx: Math.abs(rel) < 85 * DEG ? cx + fpx * azimuthToXn(rel, q.yn, k1, pitch, roll) : Infinity,
    };
  });
  const rmsDeg = Math.sqrt(residuals.reduce((s, r) => s + r.errorDeg * r.errorDeg, 0) / residuals.length);

  // Even a "perfect" 3-landmark fit carries click/coordinate noise — assume
  // at least ~0.15° of bearing noise when estimating the uncertainty.
  const sigmaRad = Math.max(rmsDeg * DEG, 0.15 * DEG);
  const uncertaintyM = positionUncertainty(cam, pts, sigmaRad);

  const maxDist = Math.max(...residuals.map((r) => r.distanceM));
  // Rays follow the great circle through each landmark. Two points suffice
  // for nearby landmarks, but a 60km ray drawn as one straight Mercator
  // segment visibly bows away from the geodesic — so sample intermediates.
  const rays: PinpointRay[] = pts.map((q, i) => {
    const d = residuals[i].distanceM * 1.12;
    const b = sphericalBearingRad(camera, q.coord);
    const steps = 16;
    const path: Coordinate[] = [];
    for (let k = 0; k <= steps; k++) path.push(destinationOf(camera, b, (d * k) / steps));
    return { id: q.id, path };
  });

  const wedge: Coordinate[] = [camera];
  const wedgeR = Math.min(Math.max(input.viewDepthM ?? maxDist * 1.18, 500), 200_000);
  const half = (hfovDeg * DEG) / 2;
  for (let i = 0; i <= 48; i++) {
    const a = heading - half + (2 * half * i) / 48;
    wedge.push(destinationOf(camera, a, wedgeR));
  }
  wedge.push(camera);

  return {
    status: 'solved',
    camera,
    headingDeg: (((heading / DEG) % 360) + 360) % 360,
    rmsDeg,
    uncertaintyM,
    exactFit: pts.length === 3,
    residuals,
    arcs: circles.map(arcToLatLng),
    rays,
    fovWedge: wedge,
  };
}
