import { describe, expect, it } from 'vitest';
import { horizonDip } from './astro';
import { projectCam } from './camera';
import { solveFix, type FixInput, type FixResult, type StarObs, type VerticalLine } from './fix';
import { solvePlate } from './identify';
import { distanceKm, loadCatalogFromDisk, makeScene, rng, type Scene } from '../test/synthetic';
import { cross, dot, expRot, mulMV, normalize, tangentBasis, type V3 } from './vec';
import { tiltFromUp, upFromTilt } from './tilt';

const DEG = Math.PI / 180;
const cat = loadCatalogFromDisk();
const W = 4032,
  H = 3024;

function plateStars(scene: Scene) {
  const sol = solvePlate(scene.detections, W, H, scene.sky, { hfovDeg: scene.spec.hfovDeg * 1.03 });
  if (!sol) throw new Error('plate solve failed');
  const stars: StarObs[] = sol.matches.map((m) => ({
    x: scene.detections[m.det].x,
    y: scene.detections[m.det].y,
    sigma: scene.detections[m.det].sigma,
    dir: [scene.sky.dirs[m.obj * 3], scene.sky.dirs[m.obj * 3 + 1], scene.sky.dirs[m.obj * 3 + 2]],
    mag: scene.sky.mags[m.obj],
    parallax: scene.sky.parallax[m.obj] || undefined,
  }));
  return { sol, stars };
}

/** A vertical world edge seen at camera-frame horizontal direction `azOffsetDeg` from the view axis. */
function verticalLine(scene: Scene, azOffsetDeg: number, e1Deg: number, e2Deg: number, clickPx: number, seed: number): VerticalLine {
  const up = scene.upCam;
  const fwd: V3 = [0, 0, 1];
  const level = normalize([fwd[0] - dot(fwd, up) * up[0], fwd[1] - dot(fwd, up) * up[1], fwd[2] - dot(fwd, up) * up[2]]);
  const side = cross(up, level);
  const a = azOffsetDeg * DEG;
  const d: V3 = normalize([
    Math.cos(a) * level[0] + Math.sin(a) * side[0],
    Math.cos(a) * level[1] + Math.sin(a) * side[1],
    Math.cos(a) * level[2] + Math.sin(a) * side[2],
  ]);
  const at = (e: number): V3 => [
    Math.cos(e * DEG) * d[0] + Math.sin(e * DEG) * up[0],
    Math.cos(e * DEG) * d[1] + Math.sin(e * DEG) * up[1],
    Math.cos(e * DEG) * d[2] + Math.sin(e * DEG) * up[2],
  ];
  const r = rng(seed);
  const pa = projectCam(scene.K, at(e1Deg))!,
    pb = projectCam(scene.K, at(e2Deg))!;
  return { a: { x: pa[0] + clickPx * r.gauss(), y: pa[1] + clickPx * r.gauss() }, b: { x: pb[0] + clickPx * r.gauss(), y: pb[1] + clickPx * r.gauss() } };
}

/** Points on the sea horizon (apparent altitude −dip) across the frame. */
function seaHorizon(scene: Scene, heightM: number, clickPx: number, seed: number) {
  const up = scene.upCam;
  const dip = horizonDip(heightM);
  const [t1, t2] = tangentBasis(up);
  const r = rng(seed);
  const pts: Array<{ x: number; y: number }> = [];
  for (let k = 0; k < 360; k += 2) {
    const th = k * DEG;
    const h: V3 = [Math.cos(th) * t1[0] + Math.sin(th) * t2[0], Math.cos(th) * t1[1] + Math.sin(th) * t2[1], Math.cos(th) * t1[2] + Math.sin(th) * t2[2]];
    const dir = normalize([
      h[0] * Math.cos(dip) - up[0] * Math.sin(dip),
      h[1] * Math.cos(dip) - up[1] * Math.sin(dip),
      h[2] * Math.cos(dip) - up[2] * Math.sin(dip),
    ]);
    const p = projectCam(scene.K, dir);
    if (p && p[0] > 50 && p[0] < W - 50 && p[1] > 50 && p[1] < H - 50) pts.push({ x: p[0] + clickPx * r.gauss(), y: p[1] + clickPx * r.gauss() });
  }
  return pts.filter((_, i) => i % Math.max(1, Math.floor(pts.length / 6)) === 0);
}

function noisyUp(up: V3, sigmaDeg: number, seed: number): V3 {
  const r = rng(seed);
  return normalize(mulMV(expRot([(r.gauss() * sigmaDeg * DEG) / Math.SQRT2, (r.gauss() * sigmaDeg * DEG) / Math.SQRT2, 0]), up));
}

/** Is p within a line answer's 95 % band — near one of its stations (they're ~333 km apart)? */
function onLine(line: NonNullable<FixResult['line']>, p: { lat: number; lng: number }): boolean {
  return line.path.some((c, i) => distanceKm({ lat: c.lat, lng: ((c.lng + 540) % 360) - 180 }, p) <= Math.hypot(line.halfWidthKm[i], 170));
}

function baseInput(scene: Scene, stars: StarObs[], sol: ReturnType<typeof plateStars>['sol']): FixInput {
  return { width: W, height: H, stars, R: sol.R, K: sol.K, gastRad: scene.gastRad, timeSigmaS: 1 };
}

const CPH = {
  lat: 55.68,
  lng: 12.57,
  date: new Date('2026-01-15T22:00:00Z'),
  width: W,
  height: H,
  hfovDeg: 69,
  azimuthDeg: 180,
  rollDeg: 4,
  noisePx: 0.4,
  seed: 11,
};

describe('position fix', () => {
  it('accelerometer: lands within its ellipse (~1° of tilt ≈ 110 km)', () => {
    const scene = makeScene(cat, { ...CPH, altitudeDeg: 30, magLimit: 5 });
    const { sol, stars } = plateStars(scene);
    const fix = solveFix({ ...baseInput(scene, stars, sol), accel: { up: noisyUp(scene.upCam, 1, 5), sigmaDeg: 1 } })!;
    const err = distanceKm(fix, CPH);
    expect(fix.quality).toBe('fix');
    expect(fix.sigmaMajorKm).toBeGreaterThan(30);
    expect(fix.sigmaMajorKm).toBeLessThan(200);
    expect(err).toBeLessThan(3 * fix.sigmaMajorKm);
  });

  it('a tilt set by hand counts with the σ it was given', () => {
    const scene = makeScene(cat, { ...CPH, altitudeDeg: 35, magLimit: 5 });
    const { sol, stars } = plateStars(scene);
    const t = tiltFromUp(scene.upCam);
    // Lined up with a flat horizon to ~0.2°.
    const fix = solveFix({ ...baseInput(scene, stars, sol), manual: { up: upFromTilt(t.pitchDeg + 0.15, t.rollDeg - 0.1), sigmaDeg: 0.3 } })!;
    expect(fix.sigmaMajorKm).toBeLessThan(45);
    expect(distanceKm(fix, CPH)).toBeLessThan(3 * fix.sigmaMajorKm);
    expect(fix.contributions.some((c) => c.source === 'manual')).toBe(true);
    expect(fix.agreement.find((a) => a.source === 'manual')!.offsetDeg).toBeLessThan(0.5);
  });

  it('two drawn verticals', () => {
    const scene = makeScene(cat, { ...CPH, altitudeDeg: 20, magLimit: 5 });
    const { sol, stars } = plateStars(scene);
    const verticals = [verticalLine(scene, -25, -12, 8, 1.5, 1), verticalLine(scene, 22, -14, 5, 1.5, 2)];
    const fix = solveFix({ ...baseInput(scene, stars, sol), verticals })!;
    const err = distanceKm(fix, CPH);
    expect(fix.sigmaMajorKm).toBeLessThan(80);
    expect(err).toBeLessThan(3 * fix.sigmaMajorKm);
  });

  it('a sea horizon pins the vertical to a few km', () => {
    const scene = makeScene(cat, { ...CPH, altitudeDeg: 18, magLimit: 5, horizonCutDeg: 2 });
    const { sol, stars } = plateStars(scene);
    const fix = solveFix({ ...baseInput(scene, stars, sol), horizon: { points: seaHorizon(scene, 3, 1.5, 4), heightM: 3 } })!;
    const err = distanceKm(fix, CPH);
    expect(fix.sigmaMajorKm).toBeLessThan(40);
    expect(err).toBeLessThan(3 * fix.sigmaMajorKm);
  });

  it('stars alone, frame reaching the horizon: refraction gives a real (coarse) fix', () => {
    const scene = makeScene(cat, { ...CPH, altitudeDeg: 22, magLimit: 5.5, noisePx: 0.3, horizonCutDeg: 3 });
    const { sol, stars } = plateStars(scene);
    const fix = solveFix(baseInput(scene, stars, sol))!;
    const err = distanceKm(fix, CPH);
    expect(fix.sigmaMajorKm).toBeLessThan(800);
    expect(err).toBeLessThan(3 * fix.sigmaMajorKm);
  }, 30_000);

  it('stars alone, frame high in the sky: honestly says it can’t tell', () => {
    const scene = makeScene(cat, { ...CPH, altitudeDeg: 65, magLimit: 5 });
    const { sol, stars } = plateStars(scene);
    const fix = solveFix(baseInput(scene, stars, sol))!;
    expect(fix.quality).not.toBe('fix');
  }, 30_000);

  it('a phone’s smooth processing wobble isn’t read as refraction', () => {
    // Pointing nearly straight up, where refraction is a sub-pixel smooth field
    // itself; then a frame-merge / lens-correction warp of ~0.7 px, alike for
    // neighbouring stars (a real Pixel Night Sight shot like this came out a
    // continent away, "weak" rather than "can't tell", before the wobble model).
    const scene = makeScene(cat, { ...CPH, altitudeDeg: 86, magLimit: 5.5, noisePx: 0.25 });
    const warp = (x: number, y: number): [number, number] => [
      0.7 * Math.sin(x / 650 + 1) * Math.cos(y / 800),
      0.7 * Math.cos(x / 750 - 0.5) * Math.sin(y / 600 + 2),
    ];
    const warped: Scene = {
      ...scene,
      detections: scene.detections.map((d) => {
        const [wx, wy] = warp(d.x, d.y);
        return { ...d, x: d.x + wx, y: d.y + wy };
      }),
    };
    const { sol, stars } = plateStars(warped);
    const fix = solveFix(baseInput(scene, stars, sol))!;
    if (fix.quality !== 'none') expect(distanceKm(fix, CPH)).toBeLessThan(3 * fix.sigmaMajorKm);
    expect(fix.warpPx).toBeGreaterThan(0.2);
  }, 30_000);

  it('held level: a line through the truth, several hundred km wide', () => {
    // Pointing 60° up, the stars are too high to say where along the line.
    const scene = makeScene(cat, { ...CPH, altitudeDeg: 60, magLimit: 5, rollDeg: 0.5 });
    const { sol, stars } = plateStars(scene);
    const fix = solveFix({ ...baseInput(scene, stars, sol), level: { sigmaDeg: 3.5 } })!;
    expect(fix.quality).toBe('line');
    expect(fix.line!.lengthKm).toBeGreaterThan(2000);
    expect(onLine(fix.line!, CPH)).toBe(true);
    const w = Math.max(...fix.line!.halfWidthKm);
    expect(w).toBeGreaterThan(400);
    expect(w).toBeLessThan(1400);
    expect(fix.contributions.find((c) => c.source === 'level')!.lineKm).not.toBeNull();
  }, 60_000);

  it('held level, frame reaching low: the stars say where along the line', () => {
    const scene = makeScene(cat, { ...CPH, altitudeDeg: 30, magLimit: 5, rollDeg: 0.5 });
    const { sol, stars } = plateStars(scene);
    const fix = solveFix({ ...baseInput(scene, stars, sol), level: { sigmaDeg: 3.5 } })!;
    expect(['fix', 'weak']).toContain(fix.quality);
    expect(distanceKm(fix, CPH)).toBeLessThan(3 * fix.sigmaMajorKm);
  }, 60_000);

  it('held level pointing straight up never pushes the answer away from the truth', () => {
    // There's no "level" overhead: its pull fades as cos(pitch), so every
    // direction near the photo's ground point stays inside its band.
    const scene = makeScene(cat, { ...CPH, altitudeDeg: 88, magLimit: 5, rollDeg: 0 });
    const { sol, stars } = plateStars(scene);
    const fix = solveFix({ ...baseInput(scene, stars, sol), level: { sigmaDeg: 3.5 } })!;
    expect(fix.quality === 'fix' || fix.quality === 'weak').toBe(false);
    if (fix.line) expect(onLine(fix.line, CPH)).toBe(true);
  }, 60_000);

  it('a phone tilted on purpose shows up against real verticals', () => {
    // A deliberate diagonal composition, well past ordinary hand wobble.
    const scene = makeScene(cat, { ...CPH, altitudeDeg: 20, magLimit: 5, rollDeg: 15 });
    const { sol, stars } = plateStars(scene);
    const verticals = [verticalLine(scene, -25, -12, 8, 1.5, 1), verticalLine(scene, 22, -14, 5, 1.5, 2)];
    const fix = solveFix({ ...baseInput(scene, stars, sol), verticals, level: { sigmaDeg: 3.5 } })!;
    const a = fix.agreement.find((x) => x.source === 'level')!;
    expect(a.offsetDeg).toBeGreaterThan(3 * a.sigmaDeg);
    expect(distanceKm(fix, CPH)).toBeLessThan(3 * fix.sigmaMajorKm);
  });

  it('everything together beats each clue alone, and the clues agree', () => {
    const scene = makeScene(cat, { ...CPH, altitudeDeg: 18, magLimit: 5, horizonCutDeg: 2 });
    const { sol, stars } = plateStars(scene);
    const fix = solveFix({
      ...baseInput(scene, stars, sol),
      accel: { up: noisyUp(scene.upCam, 1, 9), sigmaDeg: 1 },
      verticals: [verticalLine(scene, -25, -10, 8, 1.5, 3), verticalLine(scene, 22, -12, 5, 1.5, 4)],
      horizon: { points: seaHorizon(scene, 3, 1.5, 6), heightM: 3 },
    })!;
    const err = distanceKm(fix, CPH);
    expect(err).toBeLessThan(3 * fix.sigmaMajorKm);
    for (const c of fix.contributions) if (c.sigmaKm !== null) expect(fix.sigmaMajorKm).toBeLessThanOrEqual(c.sigmaKm + 1e-6);
    for (const a of fix.agreement) expect(a.offsetDeg).toBeLessThan(3 * a.sigmaDeg + 0.05);
  });

  it('is statistically honest: errors over many seeds look like the claimed σ', () => {
    const z: number[] = [];
    for (let seed = 1; seed <= 12; seed++) {
      const scene = makeScene(cat, { ...CPH, altitudeDeg: 25, magLimit: 4.8, seed, azimuthDeg: 30 * seed, lat: -40 + 7 * seed, lng: -170 + 29 * seed });
      const { sol, stars } = plateStars(scene);
      const fix = solveFix({ ...baseInput(scene, stars, sol), accel: { up: noisyUp(scene.upCam, 1, 100 + seed), sigmaDeg: 1 } })!;
      const truth = { lat: scene.spec.lat, lng: scene.spec.lng };
      // Mahalanobis distance of the miss in the (north, east) ellipse.
      const dn = (fix.lat - truth.lat) * 111.19;
      const de = (((fix.lng - truth.lng + 540) % 360) - 180) * 111.19 * Math.cos(truth.lat * DEG);
      const [[a, b], [, c]] = fix.covKm;
      const det = a * c - b * b;
      z.push(Math.sqrt((c * dn * dn - 2 * b * dn * de + a * de * de) / det));
    }
    // For a 2-D Gaussian, E[d²] = 2.
    const meanSq = z.reduce((s, v) => s + v * v, 0) / z.length;
    expect(meanSq).toBeGreaterThan(0.5);
    expect(meanSq).toBeLessThan(5);
  }, 60_000);
});
