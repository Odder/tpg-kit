import { describe, expect, it } from 'vitest';
import { AstroTime, Body, DefineStar, Equator, Observer, Refraction, Rotation_EQD_HOR, RotateVector, Vector } from 'astronomy-engine';
import { apparentStars, gast, placeOfZenith, refraction, skyTime, zenithOf } from './astro';
import { wahba, expRot, mulMV, normalize, angleBetween, mulMM, transpose, type V3 } from './vec';
import { loadCatalogFromDisk, makeScene, rng } from '../test/synthetic';
import { starLike } from './detect';
import { solvePlate } from './identify';

const DEG = Math.PI / 180;
const ARCSEC = DEG / 3600;
const cat = loadCatalogFromDisk();

describe('vector kit', () => {
  it('wahba recovers a rotation exactly', () => {
    const R = expRot([0.3, -1.1, 0.7]);
    const from: V3[] = [normalize([1, 0.2, 0.1]), normalize([0.1, 1, -0.3]), normalize([-0.2, 0.4, 1]), normalize([1, 1, 1])];
    const to = from.map((v) => mulMV(R, v));
    const est = wahba(from, to);
    from.forEach((v, i) => expect(angleBetween(mulMV(est, v), to[i])).toBeLessThan(1e-9));
  });
});

describe('sky frames', () => {
  const date = new Date('2026-10-17T21:30:00Z');

  it('zenith matches astronomy-engine’s horizon frame', () => {
    const time = skyTime(date);
    for (const [lat, lng] of [
      [55.68, 12.57],
      [-33.9, 18.4],
      [34.05, -118.25],
      [0, 179.9],
      [78, -60],
    ]) {
      const z = zenithOf(lat * DEG, lng * DEG, gast(time));
      const rot = Rotation_EQD_HOR(time, new Observer(lat, lng, 0));
      // HOR frame: x north, y west, z zenith. The EQD vector that maps to (0,0,1):
      const up = [0, 1, 2].map((k) => {
        const e = [0, 0, 0];
        e[k] = 1;
        const v = RotateVector(rot, new Vector(e[0], e[1], e[2], time));
        return v.z;
      }) as V3;
      expect(angleBetween(z, up) / ARCSEC).toBeLessThan(0.5);
      const back = placeOfZenith(z, gast(time));
      expect(back.lat).toBeCloseTo(lat, 9);
      expect(((back.lng - lng + 540) % 360) - 180).toBeCloseTo(0, 9);
    }
  });

  it('apparent places match astronomy-engine to < 1″', () => {
    const time = new AstroTime(date);
    for (const i of [0, 9, 15, 120]) {
      const raH = (cat.ra[i] / DEG / 15 + 24) % 24,
        decD = cat.dec[i] / DEG;
      const fixed = { ...cat, pmra: new Int16Array(cat.count), pmde: new Int16Array(cat.count) };
      const mine = apparentStars(fixed, date, i + 1).slice(i * 3, i * 3 + 3);
      DefineStar(Body.Star1, raH, decD, 1000);
      const eq = Equator(Body.Star1, time, new Observer(0, 0, 0), true, true);
      const ref: V3 = [Math.cos(eq.dec * DEG) * Math.cos(eq.ra * 15 * DEG), Math.cos(eq.dec * DEG) * Math.sin(eq.ra * 15 * DEG), Math.sin(eq.dec * DEG)];
      // Equator() includes the observer's diurnal aberration (≤ 0.32″).
      expect(angleBetween([mine[0], mine[1], mine[2]], ref) / ARCSEC).toBeLessThan(1);
    }
  });

  it('refraction agrees with astronomy-engine’s model', () => {
    for (const alt of [2, 5, 10, 20, 45, 70]) {
      // astronomy-engine takes the true altitude and returns the lift in degrees.
      expect(Math.abs(refraction(alt * DEG) / DEG - Refraction('normal', alt)) * 60).toBeLessThan(0.15);
    }
    expect(refraction(90 * DEG)).toBeCloseTo(0, 8);
  });
});

describe('plate solving', () => {
  const cases = [
    {
      name: 'phone main, Orion south from Copenhagen',
      lat: 55.68,
      lng: 12.57,
      date: '2026-01-15T22:00:00Z',
      hfovDeg: 69,
      azimuthDeg: 180,
      altitudeDeg: 25,
      rollDeg: 3,
      magLimit: 4.5,
    },
    {
      name: 'ultra-wide toward the zenith, LA',
      lat: 34.05,
      lng: -118.25,
      date: '2026-07-06T06:30:00Z',
      hfovDeg: 102,
      azimuthDeg: 40,
      altitudeDeg: 70,
      rollDeg: -10,
      magLimit: 4,
      k1: -0.03,
    },
    {
      name: '3× tele, deep field, Cape Town',
      lat: -33.9,
      lng: 18.4,
      date: '2026-05-01T20:00:00Z',
      hfovDeg: 26,
      azimuthDeg: 200,
      altitudeDeg: 50,
      rollDeg: 20,
      magLimit: 6.5,
    },
    {
      name: 'city sky — only the brightest stars',
      lat: 40.7,
      lng: -74,
      date: '2026-10-17T03:00:00Z',
      hfovDeg: 69,
      azimuthDeg: 90,
      altitudeDeg: 35,
      rollDeg: 0,
      magLimit: 3.2,
    },
  ];
  for (const c of cases) {
    it(c.name, () => {
      const scene = makeScene(cat, { ...c, date: new Date(c.date), width: 4032, height: 3024, falseDetections: 40, noisePx: 0.4, seed: 7 });
      expect(scene.detections.length).toBeGreaterThan(8);
      // EXIF FOV 5% off.
      const sol = solvePlate(scene.detections, 4032, 3024, scene.sky, { hfovDeg: c.hfovDeg * 1.05 });
      expect(sol, 'solved').not.toBeNull();
      const wrong = sol!.matches.filter((m) => scene.truth[m.det] !== m.obj).length;
      expect(wrong).toBeLessThanOrEqual(1);
      expect(sol!.matches.length).toBeGreaterThanOrEqual(6);
      // Pointing within a few arcminutes (refraction is absorbed into the pointing here).
      const dR = mulMM(sol!.R, transpose(scene.R));
      const angle = Math.acos(Math.min(1, (dR[0] + dR[4] + dR[8] - 1) / 2));
      expect(angle / DEG).toBeLessThan(c.altitudeDeg < 30 ? 0.3 : 0.05);
      expect(sol!.log10FalseAlarm).toBeLessThan(-10);
    }, 20_000);
  }

  it('solves a hand-trailed sky above a treeline of bright false "stars"', () => {
    // A real aurora photo failed both ways at once: every star trailed to
    // elongation ~2.5 (the seed picker wanted < 1.8), and sky showing between
    // branches made 56 of the 80 brightest detections big soft blobs.
    const W = 4032,
      H = 3024;
    const scene = makeScene(cat, {
      lat: 55.95,
      lng: -3.19,
      date: new Date('2026-11-05T22:00:00Z'),
      width: W,
      height: H,
      hfovDeg: 69,
      azimuthDeg: 0,
      altitudeDeg: 30,
      rollDeg: 1,
      magLimit: 5,
      noisePx: 0.6,
      seed: 5,
    });
    const r = rng(17);
    const dets = scene.detections.map((d) => ({ ...d, elong: 2.3 + 0.4 * r.next(), fwhm: 2.5 + 2 * r.next() }));
    const truthOf = new Map(dets.map((d, i) => [d, scene.truth[i]]));
    for (let k = 0; k < 200; k++) {
      // Treeline gaps: brighter than all but a few stars, 3–25× their size. Spread evenly
      // over log-size; in real photos the junk even thins out as it gets bigger.
      const flux = Math.pow(10, -0.4 * (-1.5 + 3.5 * r.next()));
      const gap = {
        x: 20 + r.next() * (W - 40),
        y: H * 0.85 + r.next() * H * 0.13,
        flux,
        peak: flux / 40,
        fwhm: 14 * Math.pow(8, r.next()),
        elong: 1 + 0.8 * r.next(),
        area: 400,
        snr: 80,
        saturated: false,
        sigma: 1,
      };
      dets.push(gap);
      truthOf.set(gap, -1);
    }
    for (let k = 0; k < 6; k++) {
      // House lights: compact and bright, trailed like the stars.
      const flux = Math.pow(10, -0.4 * (-0.5 + r.next()));
      const lamp = {
        x: 20 + r.next() * (W - 40),
        y: H * 0.9 + r.next() * H * 0.08,
        flux,
        peak: flux,
        fwhm: 3,
        elong: 2.5,
        area: 12,
        snr: 300,
        saturated: true,
        sigma: 1,
      };
      dets.push(lamp);
      truthOf.set(lamp, -1);
    }
    dets.sort((p, q) => q.flux - p.flux); // as the detector hands them over: brightest first
    const clean = starLike(dets);
    const sol = solvePlate(clean, W, H, scene.sky, { hfovDeg: 71 });
    expect(sol, 'solved').not.toBeNull();
    const wrong = sol!.matches.filter((m) => truthOf.get(clean[m.det]) !== m.obj).length;
    expect(wrong).toBeLessThanOrEqual(1);
    const dR = mulMM(sol!.R, transpose(scene.R));
    expect(Math.acos(Math.min(1, (dR[0] + dR[4] + dR[8] - 1) / 2)) / DEG).toBeLessThan(0.3);
  }, 30_000);

  it('solves with no FOV hint at all', () => {
    const scene = makeScene(cat, {
      lat: 48.85,
      lng: 2.35,
      date: new Date('2026-08-12T22:00:00Z'),
      width: 4032,
      height: 3024,
      hfovDeg: 55,
      azimuthDeg: 120,
      altitudeDeg: 45,
      magLimit: 5,
      seed: 3,
    });
    const sol = solvePlate(scene.detections, 4032, 3024, scene.sky, {});
    expect(sol).not.toBeNull();
    expect(Math.abs(sol!.K.f / scene.K.f - 1)).toBeLessThan(0.01);
  });
});
