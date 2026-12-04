/**
 * Synthetic night skies for tests: the real catalogue, seen from a known place
 * at a known moment through a known camera, with real refraction — so every
 * stage of the solver can be checked against the truth. Test-only.
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { apparentStars, gast, northEast, planetPositions, refraction, skyTime, zenithOf } from '../src/astro';
import { projectCam, focalFromHfov, type Intrinsics } from '../src/camera';
import { parseStarCatalog, countBrighterThan, type StarCatalog } from '../src/catalog';
import type { StarDetection } from '../src/detect';
import type { SkyObjects } from '../src/identify';
import { cross, dot, mulMV, normalize, type M3, type V3 } from '../src/vec';

const DEG = Math.PI / 180;

export function loadCatalogFromDisk(): StarCatalog {
  const dir = join(__dirname, '..', 'data');
  const buf = readFileSync(join(dir, 'stars.bin'));
  const names = JSON.parse(readFileSync(join(dir, 'star-names.json'), 'utf8'));
  return parseStarCatalog(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength), names);
}

/** Catalogue + planets as one list of apparent directions at `date`. */
export function skyObjectsAt(cat: StarCatalog, date: Date): SkyObjects & { planetFrom: number; parallax: Float64Array } {
  const stars = apparentStars(cat, date);
  const planets = planetPositions(date);
  const count = cat.count + planets.length;
  const dirs = new Float64Array(count * 3);
  dirs.set(stars);
  const mags = new Float32Array(count);
  mags.set(cat.mag);
  const parallax = new Float64Array(count);
  planets.forEach((p, k) => {
    dirs.set(p.dir, (cat.count + k) * 3);
    mags[cat.count + k] = p.mag;
    parallax[cat.count + k] = ((8.794 / 3600) * DEG) / p.distAu;
  });
  return { dirs, mags, count, planetFrom: cat.count, parallax };
}

/** Sky (EQD) → camera rotation for a camera at azimuth/altitude/roll seen from zenith z. */
export function cameraRotation(z: V3, azimuthDeg: number, altitudeDeg: number, rollDeg: number): M3 {
  const { north, east } = northEast(z);
  const az = azimuthDeg * DEG,
    alt = altitudeDeg * DEG;
  const fwd = normalize([
    Math.cos(alt) * (Math.cos(az) * north[0] + Math.sin(az) * east[0]) + Math.sin(alt) * z[0],
    Math.cos(alt) * (Math.cos(az) * north[1] + Math.sin(az) * east[1]) + Math.sin(alt) * z[1],
    Math.cos(alt) * (Math.cos(az) * north[2] + Math.sin(az) * east[2]) + Math.sin(alt) * z[2],
  ]);
  let right = normalize(cross(fwd, z));
  let down = cross(fwd, right);
  const r = rollDeg * DEG,
    c = Math.cos(r),
    s = Math.sin(r);
  const right2: V3 = [c * right[0] + s * down[0], c * right[1] + s * down[1], c * right[2] + s * down[2]];
  const down2: V3 = [-s * right[0] + c * down[0], -s * right[1] + c * down[1], -s * right[2] + c * down[2]];
  right = right2;
  down = down2;
  return [...right, ...down, ...fwd];
}

export interface SceneSpec {
  lat: number;
  lng: number;
  date: Date;
  width: number;
  height: number;
  hfovDeg: number;
  k1?: number;
  k2?: number;
  azimuthDeg: number;
  altitudeDeg: number;
  rollDeg?: number;
  /** Refraction scale the "real" atmosphere had. */
  kappa?: number;
  /** Faintest star recorded. */
  magLimit?: number;
  /** Stars below this apparent altitude are hidden (trees, haze). */
  horizonCutDeg?: number;
  /** Centroid noise, pixels. */
  noisePx?: number;
  /** Spurious detections (lights, noise) sprinkled in. */
  falseDetections?: number;
  seed?: number;
}

export interface Scene {
  spec: SceneSpec;
  zenith: V3;
  gastRad: number;
  R: M3;
  K: Intrinsics;
  upCam: V3;
  detections: StarDetection[];
  /** For each detection, the sky object it truly is (−1 = spurious). */
  truth: number[];
  sky: ReturnType<typeof skyObjectsAt>;
}

export function rng(seed: number) {
  let s = seed >>> 0 || 1;
  const next = () => {
    s ^= s << 13;
    s >>>= 0;
    s ^= s >> 17;
    s ^= s << 5;
    s >>>= 0;
    return s / 4294967296;
  };
  const gauss = () => {
    const u = Math.max(1e-12, next()),
      v = next();
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
  };
  return { next, gauss };
}

export function makeScene(cat: StarCatalog, spec: SceneSpec): Scene {
  const r = rng(spec.seed ?? 1);
  const sky = skyObjectsAt(cat, spec.date);
  const g = gast(skyTime(spec.date));
  const z = zenithOf(spec.lat * DEG, spec.lng * DEG, g);
  const R = cameraRotation(z, spec.azimuthDeg, spec.altitudeDeg, spec.rollDeg ?? 0);
  const K: Intrinsics = { f: focalFromHfov(spec.hfovDeg, spec.width), cx: spec.width / 2, cy: spec.height / 2, k1: spec.k1 ?? 0, k2: spec.k2 ?? 0 };
  const kappa = spec.kappa ?? 1;
  const magLimit = spec.magLimit ?? 5.5;
  const cut = (spec.horizonCutDeg ?? 3) * DEG;
  const noise = spec.noisePx ?? 0.3;
  const dets: Array<StarDetection & { truth: number }> = [];
  const n = countBrighterThan(cat, magLimit);
  const candidates = [...Array.from({ length: n }, (_, i) => i), ...Array.from({ length: sky.count - sky.planetFrom }, (_, k) => sky.planetFrom + k)];
  for (const i of candidates) {
    if (sky.mags[i] > magLimit) continue;
    const s: V3 = [sky.dirs[i * 3], sky.dirs[i * 3 + 1], sky.dirs[i * 3 + 2]];
    const h = Math.asin(dot(s, z));
    const ref = refraction(h, kappa);
    const perp = normalize([z[0] - dot(z, s) * s[0], z[1] - dot(z, s) * s[1], z[2] - dot(z, s) * s[2]]);
    const a: V3 = [
      s[0] * Math.cos(ref) + perp[0] * Math.sin(ref),
      s[1] * Math.cos(ref) + perp[1] * Math.sin(ref),
      s[2] * Math.cos(ref) + perp[2] * Math.sin(ref),
    ];
    if (Math.asin(dot(a, z)) < cut) continue;
    const p = projectCam(K, mulMV(R, a));
    if (!p || p[0] < 5 || p[1] < 5 || p[0] > spec.width - 5 || p[1] > spec.height - 5) continue;
    const flux = Math.pow(10, -0.4 * sky.mags[i]);
    dets.push({
      x: p[0] + noise * r.gauss(),
      y: p[1] + noise * r.gauss(),
      flux,
      peak: flux,
      fwhm: 2.5,
      elong: 1.05,
      area: 9,
      snr: 50,
      saturated: false,
      sigma: noise,
      truth: i,
    });
  }
  for (let k = 0; k < (spec.falseDetections ?? 0); k++) {
    const flux = Math.pow(10, -0.4 * (1 + 5 * r.next()));
    dets.push({
      x: 10 + r.next() * (spec.width - 20),
      y: 10 + r.next() * (spec.height - 20),
      flux,
      peak: flux,
      fwhm: 2.5,
      elong: 1.1,
      area: 9,
      snr: 30,
      saturated: false,
      sigma: noise,
      truth: -1,
    });
  }
  dets.sort((a, b) => b.flux - a.flux);
  return {
    spec,
    zenith: z,
    gastRad: g,
    R,
    K,
    upCam: mulMV(R, z),
    detections: dets.map(({ truth: _t, ...d }) => d),
    truth: dets.map((d) => d.truth),
    sky,
  };
}

/** Great-circle distance between two lat/lng points, km. */
export function distanceKm(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const p1 = a.lat * DEG,
    p2 = b.lat * DEG,
    dl = (b.lng - a.lng) * DEG;
  const h = Math.sin((p2 - p1) / 2) ** 2 + Math.cos(p1) * Math.cos(p2) * Math.sin(dl / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.min(1, Math.sqrt(h)));
}
