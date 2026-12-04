import { describe, expect, it } from 'vitest';
import { buildRadiusGraph } from './engine';
import { decodeField, fieldTile } from './field';
import { RadiusService } from './service';
import { FIELD_MAX_KM, FIELD_TILE_SIZE } from './constants';

const DEG = Math.PI / 180;
const R = 6371.0088;
type LatLng = [number, number];

function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const uniform = (rand: () => number): LatLng => [Math.asin(2 * rand() - 1) / DEG, rand() * 360 - 180];

function haversine(a: LatLng, b: LatLng): number {
  const dLat = (b[0] - a[0]) * DEG;
  const dLng = (b[1] - a[1]) * DEG;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a[0] * DEG) * Math.cos(b[0] * DEG) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Where pixel (i, j) of tile z/x/y samples the field. */
function pixelCentre(z: number, x: number, y: number, i: number, j: number, size: number): LatLng {
  const world = size * 2 ** z;
  const lng = ((x * size + i + 0.5) / world) * 360 - 180;
  const lat = Math.atan(Math.sinh(Math.PI * (1 - (2 * (y * size + j + 0.5)) / world))) / DEG;
  return [lat, lng];
}

/** Every pixel of the tile against the brute-force nearest distance. */
function expectExact(pts: LatLng[], z: number, x: number, y: number, size = 64) {
  const g = buildRadiusGraph(pts.flat());
  const { pixels } = fieldTile(g, z, x, y, size);
  let worst = 0;
  for (let j = 0; j < size; j++) {
    for (let i = 0; i < size; i++) {
      const q = pixelCentre(z, x, y, i, j, size);
      let best = Infinity;
      for (const p of pts) best = Math.min(best, haversine(q, p));
      const o = 4 * (j * size + i);
      expect(pixels[o + 3]).toBe(255);
      worst = Math.max(worst, Math.abs(decodeField(pixels[o], pixels[o + 1], pixels[o + 2]) - Math.min(best, FIELD_MAX_KM)));
    }
  }
  // the encoding's half-unit, plus float noise
  expect(worst).toBeLessThan(0.0006);
}

describe('distance field tiles', () => {
  it('is exact everywhere on the world tile', () => {
    const rand = rng(1);
    expectExact(
      Array.from({ length: 400 }, () => uniform(rand)),
      0,
      0,
      0,
    );
  });

  it('is exact on a deep tile inside a dense cluster', () => {
    const rand = rng(2);
    // 3000 points in ~20 km around Copenhagen; z12 tile over its centre
    const pts = Array.from({ length: 3000 }, (): LatLng => [55.68 + (rand() - 0.5) * 0.2, 12.57 + (rand() - 0.5) * 0.3]);
    const n = 2 ** 12;
    const x = Math.floor(((12.57 + 180) / 360) * n);
    const y = Math.floor(((1 - Math.log(Math.tan(55.68 * DEG) + 1 / Math.cos(55.68 * DEG)) / Math.PI) / 2) * n);
    expectExact(pts, 12, x, y);
  });

  it('is exact across the antimeridian and near the poles', () => {
    const rand = rng(3);
    const pts = Array.from({ length: 300 }, (): LatLng => [60 + rand() * 29, rand() < 0.5 ? 170 + rand() * 10 : -180 + rand() * 10]);
    expectExact(pts, 2, 0, 0); // west edge, top row
    expectExact(pts, 2, 3, 0); // east edge, top row
  });

  it('handles one point and two points', () => {
    expectExact([[10, 20]], 1, 1, 0);
    expectExact(
      [
        [-30, 100],
        [40, -60],
      ],
      0,
      0,
      0,
    );
  });

  it('is served by the service per tileset, and forgets old fields', () => {
    const s = new RadiusService();
    const a = s.field('a', new Float64Array([0, 0, 10, 10, -20, 40]));
    expect(a.sites).toBe(3);
    expect(s.field('a', new Float64Array([0, 0, 10, 10, -20, 40])).tileset).toBe(a.tileset);
    const px = s.fieldTile(a.tileset, 0, 0, 0)!;
    expect(px.length).toBe(FIELD_TILE_SIZE * FIELD_TILE_SIZE * 4);
    s.field('b', new Float64Array([5, 5]));
    s.field('c', new Float64Array([6, 6]));
    expect(s.fieldTile(a.tileset, 0, 0, 0)).toBeNull();
  });
});
