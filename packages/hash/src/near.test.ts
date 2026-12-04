import { describe, expect, it } from 'vitest';
import { digits24, hashWords, decodeOutput, hashCoord } from './sheet';
import { prepareTargets, cellPlace } from './invert';
import { nearestKm } from './search';
import { PhotoIndex, nearestWinningSpots } from './near';

function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const R = 6371.0088;
const DEG = Math.PI / 180;
const havKm = (a: { lat: number; lng: number }, b: { lat: number; lng: number }) => {
  const s = Math.sin(((b.lat - a.lat) * DEG) / 2);
  const l = Math.sin(((b.lng - a.lng) * DEG) / 2);
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(s * s + Math.cos(a.lat * DEG) * Math.cos(b.lat * DEG) * l * l)));
};

describe('photo index', () => {
  it('finds the true nearest photo', () => {
    const rand = rng(4);
    const n = 500;
    const ll = new Float64Array(2 * n);
    for (let i = 0; i < n; i++) {
      ll[2 * i] = rand() * 160 - 80;
      ll[2 * i + 1] = rand() * 360 - 180;
    }
    const index = new PhotoIndex(ll);
    for (let s = 0; s < 200; s++) {
      const q = { lat: rand() * 160 - 80, lng: rand() * 360 - 180 };
      let best = Infinity;
      for (let i = 0; i < n; i++) best = Math.min(best, havKm(q, { lat: ll[2 * i], lng: ll[2 * i + 1] }));
      expect(index.nearestKm(q.lat, q.lng).km).toBeCloseTo(best, 6);
    }
  });
});

describe('max-points spots near photos', () => {
  it('finds the nearest winning cell — nothing closer wins (brute force around the photo)', () => {
    const rand = rng(8);
    for (let trial = 0; trial < 4; trial++) {
      const target = { lat: rand() * 120 - 60, lng: rand() * 360 - 180 };
      const photo = { lat: rand() * 120 - 60, lng: rand() * 360 - 180 };
      const winKm = 30; // dense enough to brute-force the neighbourhood
      const T = prepareTargets([target]);
      const { spots } = nearestWinningSpots(T, [target], winKm, new PhotoIndex(Float64Array.of(photo.lat, photo.lng)), 3);
      expect(spots.length).toBe(3);
      for (let i = 1; i < spots.length; i++) expect(spots[i].fromKm).toBeGreaterThanOrEqual(spots[i - 1].fromKm);
      for (const s of spots) {
        expect(s.km).toBeLessThan(winKm);
        expect(nearestKm([target], hashCoord(parseFloat(s.text.lat), parseFloat(s.text.lng)))).toBeCloseTo(s.km, 9);
      }
      // every cell whose middle is nearer than the nearest found: none may win
      const d = spots[0].fromKm;
      const sinLo = Math.sin((photo.lat - d / R / DEG - 0.001) * DEG);
      const sinHi = Math.sin((photo.lat + d / R / DEG + 0.001) * DEG);
      const dLng = d / R / Math.cos(photo.lat * DEG) / DEG + 0.001;
      const north = photo.lat > 0;
      const aLo = digits24(Math.min(Math.abs(sinLo), Math.abs(sinHi)));
      const aHi = digits24(Math.max(Math.abs(sinLo), Math.abs(sinHi))) + 1;
      const side = photo.lng >= 0 ? 1 : -1;
      const bLo = digits24(Math.max(0, Math.abs(photo.lng) - dLng) / 180);
      const bHi = digits24(Math.min(180, Math.abs(photo.lng) + dLng) / 180) + 1;
      let closer = 0;
      for (let n = aLo; n <= aHi; n++) {
        for (let m = bLo; m <= bHi; m++) {
          const a = (north ? 2 ** 24 : 0) + n;
          const cell = cellPlace(a, m, side as 1 | -1);
          if (havKm(photo, cell) >= d - 1e-9) continue;
          const { p, q } = hashWords(a, m);
          if (nearestKm([target], decodeOutput(p, q)) < winKm) closer++;
        }
      }
      expect(closer).toBe(0);
    }
    // the brute force walks ~10⁶ cells: seconds, more on a busy machine
  }, 30000);

  it('finds 100 m spots for a photo collection in reasonable time', () => {
    const rand = rng(12);
    const target = { lat: 48.8584, lng: 2.2945 };
    const n = 2000;
    const ll = new Float64Array(2 * n);
    for (let i = 0; i < n; i++) {
      ll[2 * i] = 50 + rand() * 6;
      ll[2 * i + 1] = 5 + rand() * 10;
    }
    const t0 = performance.now();
    const { spots } = nearestWinningSpots(prepareTargets([target]), [target], 0.1, new PhotoIndex(ll), 5);
    const ms = performance.now() - t0;
    expect(spots.length).toBe(5);
    for (const s of spots) expect(s.km).toBeLessThan(0.1);
    expect(ms).toBeLessThan(20000);
    console.log(`5 spots near 2000 photos in ${ms.toFixed(0)} ms; nearest ${(spots[0].fromKm * 1000).toFixed(0)} m from a photo`);
  });
});
