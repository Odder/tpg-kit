/**
 * Drawing helpers: the fix's shapes on the map (error ellipse, circles of
 * equal altitude) and the fitted sky's shapes on the photo (the horizon and
 * altitude rings). All exact spherical geometry, sampled only for drawing.
 */

import { projectCam, type Intrinsics } from './camera';
import { normalize, tangentBasis, type V3 } from './vec';

const DEG = Math.PI / 180;
const R_KM = 6371;

export interface LatLng {
  lat: number;
  lng: number;
}

/** Point at great-circle `distKm` from `from` on initial bearing `bearingDeg`. */
export function destination(from: LatLng, bearingDeg: number, distKm: number): LatLng {
  const d = distKm / R_KM,
    b = bearingDeg * DEG;
  const p1 = from.lat * DEG,
    l1 = from.lng * DEG;
  const p2 = Math.asin(Math.sin(p1) * Math.cos(d) + Math.cos(p1) * Math.sin(d) * Math.cos(b));
  const l2 = l1 + Math.atan2(Math.sin(b) * Math.sin(d) * Math.cos(p1), Math.cos(d) - Math.sin(p1) * Math.sin(p2));
  return { lat: p2 / DEG, lng: l2 / DEG };
}

/** Make a path's longitudes continuous (no ±180 jumps), so MapLibre draws it across the antimeridian. */
export function unwrap(path: LatLng[]): LatLng[] {
  const out: LatLng[] = [];
  for (const p of path) {
    if (!out.length) {
      out.push({ ...p });
      continue;
    }
    let lng = p.lng;
    const prev = out[out.length - 1].lng;
    while (lng - prev > 180) lng -= 360;
    while (lng - prev < -180) lng += 360;
    out.push({ lat: p.lat, lng });
  }
  return out;
}

/** Closed ring of an error ellipse (cov in km², north/east) scaled by k (2.45 ≈ 95 %). */
export function ellipseRing(center: LatLng, covKm: [[number, number], [number, number]], k: number, n = 96): LatLng[] {
  const [[a, b], [, c]] = covKm;
  // Cholesky of the 2×2 covariance maps the unit circle onto the ellipse.
  const l11 = Math.sqrt(Math.max(0, a));
  const l21 = l11 > 0 ? b / l11 : 0;
  const l22 = Math.sqrt(Math.max(0, c - l21 * l21));
  const ring: LatLng[] = [];
  for (let i = 0; i <= n; i++) {
    const t = (2 * Math.PI * i) / n;
    const u = Math.cos(t),
      v = Math.sin(t);
    const dn = k * l11 * u,
      de = k * (l21 * u + l22 * v);
    ring.push(destination(center, Math.atan2(de, dn) / DEG, Math.hypot(dn, de)));
  }
  return unwrap(ring);
}

/** Closed small circle of angular radius `radiusDeg` around `center`. */
export function smallCircle(center: LatLng, radiusDeg: number, n = 180): LatLng[] {
  const ring: LatLng[] = [];
  for (let i = 0; i <= n; i++) ring.push(destination(center, (360 * i) / n, radiusDeg * DEG * R_KM));
  return unwrap(ring);
}

/**
 * The circle of directions at altitude `altDeg` around camera-frame "up",
 * projected into the photo: flat [x, y, …] polylines, split where the circle
 * leaves the (generously padded) frame or goes behind the camera.
 */
export function altitudeCurve(up: V3, K: Intrinsics, W: number, H: number, altDeg: number, n = 720): number[][] {
  const u = normalize(up);
  const [t1, t2] = tangentBasis(u);
  const ca = Math.cos(altDeg * DEG),
    sa = Math.sin(altDeg * DEG);
  const paths: number[][] = [];
  let cur: number[] = [];
  const pad = Math.max(W, H);
  for (let i = 0; i <= n; i++) {
    const th = (2 * Math.PI * i) / n;
    const d: V3 = [
      ca * (Math.cos(th) * t1[0] + Math.sin(th) * t2[0]) + sa * u[0],
      ca * (Math.cos(th) * t1[1] + Math.sin(th) * t2[1]) + sa * u[1],
      ca * (Math.cos(th) * t1[2] + Math.sin(th) * t2[2]) + sa * u[2],
    ];
    const p = d[2] > 0.05 ? projectCam(K, d) : null;
    if (p && p[0] > -pad && p[0] < W + pad && p[1] > -pad && p[1] < H + pad) cur.push(p[0], p[1]);
    else if (cur.length) {
      if (cur.length >= 4) paths.push(cur);
      cur = [];
    }
  }
  if (cur.length >= 4) paths.push(cur);
  return paths;
}
