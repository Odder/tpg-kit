import { describe, expect, it } from 'vitest';
import { OUT_BITS, decodeOutput, hashWords } from './sheet';
import { EARTH_RADIUS_KM, centralAngle, preimages } from './invert';
import { CELL_AREA_M2, countWithin } from './count';

const S = 2 ** OUT_BITS;
const TOP = S - 1;

/** Every output point within km of a target, by looking at each one in a box sure to hold them all. */
function bruteCount(targets: { lat: number; lng: number }[], km: number): number {
  const d = km / EARTH_RADIUS_KM;
  const seen = new Set<number>();
  for (const t of targets) {
    const phi = (t.lat * Math.PI) / 180;
    // |Δ sin φ| ≤ |Δφ| ≤ d; |Δλ| ≤ d / cos(the most poleward latitude in reach)
    const ku = Math.ceil(d * S) + 3;
    const kv = Math.ceil(((d / Math.cos(Math.min(Math.PI / 2 - 1e-9, Math.abs(phi) + d))) * S) / Math.PI) + 3;
    const uc = Math.round(Math.abs(Math.sin(phi)) * S);
    const vc = Math.round((Math.abs(t.lng) / 180) * S);
    for (let sigma = 0; sigma < 2; sigma++)
      for (let u = Math.max(0, uc - ku); u <= Math.min(TOP, uc + ku); u++)
        for (let tau = 0; tau < 2; tau++)
          for (let v = Math.max(0, vc - kv); v <= Math.min(TOP, vc + kv); v++) {
            const p = sigma * S + u;
            const q = tau * S + v;
            const h = decodeOutput(p, q);
            if (centralAngle(h.lat, h.lng, t.lat, t.lng) * EARTH_RADIUS_KM <= km) seen.add(p * 2 ** 23 + q);
          }
  }
  return seen.size;
}

describe('counting every cell in reach', () => {
  it('finds exactly the output points a brute-force scan finds', () => {
    const cases: [{ lat: number; lng: number }[], number][] = [
      [[{ lat: 48.8584, lng: 2.2945 }], 0.03],
      [[{ lat: 48.8584, lng: 2.2945 }], 0.2],
      [[{ lat: 48.8584, lng: 2.2945 }], 1],
      // on the equator and the prime meridian: four signs meet, and ±0 are two outputs each
      [[{ lat: 0.00001, lng: 0.00002 }], 0.2],
      // across the antimeridian
      [[{ lat: -0.00001, lng: 179.99995 }], 0.2],
      [[{ lat: -33.85, lng: -179.9999 }], 0.5],
      // far north, where a row of longitudes is long
      [[{ lat: 78.2232, lng: 15.6267 }], 0.2],
      // two targets whose circles overlap: their union
      [
        [
          { lat: 51.5007, lng: -0.1246 },
          { lat: 51.5017, lng: -0.1236 },
        ],
        0.2,
      ],
    ];
    for (const [targets, km] of cases) {
      expect(countWithin(targets, km).outputs).toBe(bruteCount(targets, km));
    }
  });

  it('counts 16 cells per output: 8 input words, each east and west', () => {
    const t = { lat: 48.8584, lng: 2.2945 };
    const res = countWithin([t], 0.1);
    expect(res.cells).toBe(res.outputs * 16);
    // the 8 words of outputs in reach really hash there
    const s = Math.round(Math.sin((t.lat * Math.PI) / 180) * S);
    const v = Math.round((t.lng / 180) * S);
    for (const [du, dv] of [
      [0, 0],
      [3, -2],
      [-5, 4],
    ]) {
      const p = S + s + du;
      const q = S + v + dv;
      const words = preimages(p, q);
      expect(new Set(words.map((w) => `${w.a},${w.b}`)).size).toBe(8);
      for (const w of words) expect(hashWords(w.a, w.b)).toEqual({ p, q });
    }
  });

  it("adds up to the circle's own area: the hash moves every spot but keeps area", () => {
    for (const km of [0.1, 0.2, 5]) {
      const { cells } = countWithin([{ lat: 48.8584, lng: 2.2945 }], km);
      const circle = 2 * Math.PI * (EARTH_RADIUS_KM * 1000) ** 2 * (1 - Math.cos(km / EARTH_RADIUS_KM));
      expect(Math.abs((cells * CELL_AREA_M2) / circle - 1)).toBeLessThan(0.02);
    }
  });
});
