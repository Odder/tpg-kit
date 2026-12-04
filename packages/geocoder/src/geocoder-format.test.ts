import { describe, expect, it } from 'vitest';
import { decodeGeoMap, encodeGeoMap, SCALE, type GeoPolygons, type RawFeature } from './geocoder-format';

// The format must give back exactly what went in: the same rings (an island
// may start at another vertex, the direction is kept), claims and names.

const ring = (...pts: [number, number][]) => Int32Array.from(pts.flat());

/** Decoded rings as open integer rings, per feature, per polygon. */
function rings(g: GeoPolygons): number[][][][] {
  const out: number[][][][] = g.features.map(() => []);
  for (let p = 0; p + 1 < g.polyRings.length; p++) {
    const poly: number[][] = [];
    for (let r = g.polyRings[p]; r < g.polyRings[p + 1]; r++) {
      const pts: number[] = [];
      for (let v = g.ringStart[r]; v < g.ringStart[r + 1] - 1; v++) pts.push(g.X[v], g.Y[v]);
      expect(g.X[g.ringStart[r + 1] - 1]).toBe(g.X[g.ringStart[r]]); // closed
      expect(g.Y[g.ringStart[r + 1] - 1]).toBe(g.Y[g.ringStart[r]]);
      poly.push(pts);
    }
    out[g.polyFeature[p]].push(poly);
  }
  return out;
}

/** Same ring, same direction, any starting vertex. */
function sameRing(a: number[], b: number[]): boolean {
  if (a.length !== b.length) return false;
  const n = a.length / 2;
  for (let s = 0; s < n; s++) {
    let ok = true;
    for (let i = 0; i < n && ok; i++) {
      const j = (s + i) % n;
      ok = a[2 * i] === b[2 * j] && a[2 * i + 1] === b[2 * j + 1];
    }
    if (ok) return true;
  }
  return false;
}

function roundTrip(features: RawFeature[]) {
  const bytes = encodeGeoMap(features);
  const g = decodeGeoMap(bytes);
  expect(g.features).toEqual(features.map((f) => ({ claims: f.claims, name: f.name })));
  const back = rings(g);
  features.forEach((f, i) => {
    expect(back[i].length).toBe(f.polygons.length);
    f.polygons.forEach((poly, p) => {
      expect(back[i][p].length).toBe(poly.length);
      poly.forEach((r, k) => expect(sameRing(Array.from(r), back[i][p][k])).toBe(true));
    });
  });
  return bytes;
}

function rng(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

describe('geocoding map format', () => {
  it('round-trips shared borders, holes, enclaves and islands', () => {
    // A and B share an edge; A has a hole filled by C (an enclave); D is an island.
    const a = ring([0, 0], [100, 0], [100, 100], [0, 100]);
    const aHole = ring([20, 20], [20, 40], [40, 40], [40, 20]);
    const b = ring([100, 0], [200, 0], [200, 100], [100, 100]);
    const c = ring([20, 20], [40, 20], [40, 40], [20, 40]);
    const d = ring([500, 500], [510, 500], [505, 520]);
    roundTrip([
      { claims: ['AR'], name: 'Argentina', polygons: [[a, aHole], [d]] },
      { claims: ['CL'], name: 'Chile', polygons: [[b]] },
      { claims: ['AR', 'CL'], name: '', polygons: [[c]] },
      { claims: [], name: 'Bir Tawil — بئر طويل', polygons: [] },
    ]);
  });

  it('round-trips real-sized coordinates in every direction', () => {
    const r = rng(7);
    const features: RawFeature[] = [];
    for (let f = 0; f < 6; f++) {
      const polygons: Int32Array[][] = [];
      for (let p = 0; p < 5; p++) {
        // A wobbly circle anywhere on Earth, steps from 1 unit to tens of km.
        const cx = Math.round((r() * 2 - 1) * 179 * SCALE),
          cy = Math.round((r() * 2 - 1) * 85 * SCALE);
        const rad = 10 + r() * 200000;
        const n = 3 + Math.floor(r() * 400);
        const pts: [number, number][] = [];
        for (let i = 0; i < n; i++) {
          const t = (i / n) * 2 * Math.PI,
            w = rad * (0.6 + 0.4 * r());
          pts.push([cx + Math.round(Math.cos(t) * w), cy + Math.round(Math.sin(t) * w)]);
        }
        polygons.push([ring(...pts)]);
      }
      features.push({ claims: [String.fromCharCode(65 + f, 65 + f)], name: `F${f}`, polygons });
    }
    roundTrip(features);
  });

  it('stores a shared border once', () => {
    // Two countries along a long, detailed shared border.
    const border: [number, number][] = [];
    const r = rng(3);
    for (let i = 0; i <= 2000; i++) border.push([i * 50, Math.round(r() * 400)]);
    const north = ring(...border, [100000, 100000], [0, 100000]);
    const south = ring(...[...border].reverse(), [0, -100000], [100000, -100000]);
    const both = roundTrip([
      { claims: ['NN'], name: 'North', polygons: [[north]] },
      { claims: ['SS'], name: 'South', polygons: [[south]] },
    ]);
    const one = roundTrip([{ claims: ['NN'], name: 'North', polygons: [[north]] }]);
    expect(both.length).toBeLessThan(one.length * 1.1);
  });

  it('keeps a coarser grid exact (coordinates in grid steps)', () => {
    // Step 4: integers count 4e-5 degrees.
    const sq = ring([0, 0], [250, 0], [250, 250], [0, 250]);
    const g = decodeGeoMap(encodeGeoMap([{ claims: ['NO'], name: 'Norway', polygons: [[sq]] }], 4));
    expect(g.scale).toBe(SCALE / 4);
    expect(Array.from(g.X.slice(0, 5), (x) => x / g.scale)).toEqual([0, 0.01, 0.01, 0, 0]);
    expect(Array.from(g.Y.slice(0, 5), (y) => y / g.scale)).toEqual([0, 0, 0.01, 0.01, 0]);
  });

  it('refuses damaged files and other files', () => {
    const bytes = encodeGeoMap([{ claims: ['FR'], name: 'France', polygons: [[ring([0, 0], [1000, 0], [500, 900])]] }]);
    // A flipped bit in the stream (not in the coder's trailing flush bytes).
    const bad = bytes.slice();
    bad[30] ^= 0x10;
    expect(() => decodeGeoMap(bad)).toThrow(/damaged/);
    const badSum = bytes.slice();
    badSum[5] ^= 1;
    expect(() => decodeGeoMap(badSum)).toThrow(/damaged \(checksum\)/);
    expect(() => decodeGeoMap(new TextEncoder().encode('{"type":"FeatureCollection"}'))).toThrow(/not a geocoding map/);
  });
});
