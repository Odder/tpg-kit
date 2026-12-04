/**
 * The camera model: a rotation R (sky frame → camera) and pinhole intrinsics
 * with Brown–Conrady distortion — radial k₁ (as in Pinpoint) and k₂ (star
 * fields reach the corners of wide lenses), plus the small non-radial terms a
 * phone's lens correction can leave behind: decentring p₁, p₂ and a pixel
 * aspect. Those last three are tiny, but atmospheric refraction squashes the
 * star field vertically by a similar amount, so the fix must be allowed to
 * mistake one for the other — that's what keeps a stars-only answer honest.
 *
 * Camera frame: x right, y down, z forward (as rectify.ts). A direction c in
 * that frame lands at
 *
 *   xₙ = c.x / c.z,  yₙ = c.y / c.z,  r² = xₙ² + yₙ²,  d = 1 + k₁r² + k₂r⁴
 *   x_d = xₙ·d + 2p₁xₙyₙ + p₂(r² + 2xₙ²)
 *   y_d = yₙ·d + p₁(r² + 2yₙ²) + 2p₂xₙyₙ
 *   u = cx + f · x_d,   v = cy + f · (1 + aspect) · y_d
 *
 * Pixel coordinates run 0…W across the displayed (upright) image, so the
 * centre of the top-left pixel is (0.5, 0.5).
 */

import type { M3, V3 } from './vec';

export interface Intrinsics {
  /** Focal length, pixels. */
  f: number;
  /** Optical centre, pixels. */
  cx: number;
  cy: number;
  k1: number;
  k2: number;
  /** Decentring (tangential) distortion; 0 when absent. */
  p1?: number;
  p2?: number;
  /** Vertical scale relative to horizontal, minus 1; 0 when absent. */
  aspect?: number;
}

export function focalFromHfov(hfovDeg: number, widthPx: number): number {
  return widthPx / 2 / Math.tan((hfovDeg * Math.PI) / 360);
}

export function hfovFromFocal(f: number, widthPx: number): number {
  return (2 * Math.atan(widthPx / 2 / f) * 180) / Math.PI;
}

/** Beyond ~68° off-axis no phone lens model means anything. */
const MAX_R2 = 6.25;

/**
 * Project a camera-frame direction; null when it's behind or beside the
 * camera, or so far off-axis that the distortion polynomial — fitted inside
 * the frame — has turned back on itself (it would fold a star from 60° away
 * into the middle of the picture).
 */
export function projectCam(K: Intrinsics, c: V3): [number, number] | null {
  if (!(c[2] > 1e-3)) return null;
  const xn = c[0] / c[2],
    yn = c[1] / c[2];
  const r2 = xn * xn + yn * yn;
  if (r2 > MAX_R2 || 1 + 3 * K.k1 * r2 + 5 * K.k2 * r2 * r2 < 0.2) return null;
  const [xd, yd] = distortNormalized(K, xn, yn);
  return [K.cx + K.f * xd, K.cy + K.f * (1 + (K.aspect ?? 0)) * yd];
}

export function distortNormalized(K: Intrinsics, xn: number, yn: number): [number, number] {
  const r2 = xn * xn + yn * yn;
  const d = 1 + K.k1 * r2 + K.k2 * r2 * r2;
  const p1 = K.p1 ?? 0,
    p2 = K.p2 ?? 0;
  return [xn * d + 2 * p1 * xn * yn + p2 * (r2 + 2 * xn * xn), yn * d + p1 * (r2 + 2 * yn * yn) + 2 * p2 * xn * yn];
}

/** Project a sky-frame direction through rotation R. */
export function projectSky(R: M3, K: Intrinsics, s: V3): [number, number] | null {
  return projectCam(K, [R[0] * s[0] + R[1] * s[1] + R[2] * s[2], R[3] * s[0] + R[4] * s[1] + R[5] * s[2], R[6] * s[0] + R[7] * s[1] + R[8] * s[2]]);
}

/** Undistorted normalised coordinates of a pixel. */
export function undistort(K: Intrinsics, u: number, v: number): [number, number] {
  const xd = (u - K.cx) / K.f,
    yd = (v - K.cy) / K.f / (1 + (K.aspect ?? 0));
  if (K.p1 || K.p2) {
    // Fixed-point iteration on the full model (the non-radial terms are tiny).
    let x = xd,
      y = yd;
    for (let i = 0; i < 20; i++) {
      const [px, py] = distortNormalized(K, x, y);
      x += xd - px;
      y += yd - py;
    }
    return [x, y];
  }
  const rd = Math.hypot(xd, yd);
  if (rd < 1e-12 || (K.k1 === 0 && K.k2 === 0)) return [xd, yd];
  let r = rd;
  for (let i = 0; i < 20; i++) {
    const r2 = r * r;
    const g = r * (1 + K.k1 * r2 + K.k2 * r2 * r2) - rd;
    const dg = 1 + 3 * K.k1 * r2 + 5 * K.k2 * r2 * r2;
    if (!(Math.abs(dg) > 1e-9)) break;
    const step = g / dg;
    r -= step;
    if (Math.abs(step) < 1e-15) break;
  }
  const s = r > 0 ? r / rd : 1;
  return [xd * s, yd * s];
}

/** Unit camera-frame ray through a pixel. */
export function pixelRay(K: Intrinsics, u: number, v: number): V3 {
  const [x, y] = undistort(K, u, v);
  const n = Math.hypot(x, y, 1);
  return [x / n, y / n, 1 / n];
}
