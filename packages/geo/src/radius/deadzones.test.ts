import { describe, expect, it } from 'vitest';
import { buildRadiusGraph, keepPolygonsContaining, pointInRing, radiusContours, type RadiusGeometry } from './engine';
import { buildVoronoiField, findDeadzones, regionSites } from './deadzones';

const R = 6371.0088;
const DEG = Math.PI / 180;
type LatLng = [number, number];

function distKm(a: LatLng, b: LatLng): number {
  const [la1, lo1] = [a[0] * DEG, a[1] * DEG];
  const [la2, lo2] = [b[0] * DEG, b[1] * DEG];
  const h = Math.sin((la2 - la1) / 2) ** 2 + Math.cos(la1) * Math.cos(la2) * Math.sin((lo2 - lo1) / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}
const nearestKm = (pts: LatLng[], p: LatLng) => pts.reduce((m, q) => Math.min(m, distKm(q, p)), Infinity);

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

/** Evenly spread points over the sphere. */
function fibonacci(n: number): LatLng[] {
  const out: LatLng[] = [];
  const golden = Math.PI * (3 - Math.sqrt(5));
  for (let i = 0; i < n; i++) {
    const z = 1 - (2 * (i + 0.5)) / n;
    const lng = (((((i * golden) / DEG + 180) % 360) + 360) % 360) - 180;
    out.push([Math.asin(z) / DEG, lng]);
  }
  return out;
}

/** Step `km` from p along bearing `deg`. */
function step(p: LatLng, deg: number, km: number): LatLng {
  const d = km / R;
  const b = deg * DEG;
  const la = p[0] * DEG;
  const lo = p[1] * DEG;
  const la2 = Math.asin(Math.sin(la) * Math.cos(d) + Math.cos(la) * Math.sin(d) * Math.cos(b));
  const lo2 = lo + Math.atan2(Math.sin(b) * Math.sin(d) * Math.cos(la), Math.cos(d) - Math.sin(la) * Math.sin(la2));
  return [la2 / DEG, lo2 / DEG];
}

describe('deadzones', () => {
  it('puts every deadzone at the centre of an empty circle, at a local maximum', () => {
    const rand = rng(1);
    const pts: LatLng[] = [];
    for (let i = 0; i < 400; i++) pts.push(uniform(rand));
    const zones = findDeadzones(buildRadiusGraph(pts.flat()), 60);
    expect(zones.length).toBeGreaterThan(30);
    for (const z of zones) {
      const c: LatLng = [z.lat, z.lng];
      expect(Math.abs(nearestKm(pts, c) - z.depthKm)).toBeLessThan(1e-6 * z.depthKm);
      for (const t of z.touching) expect(Math.abs(distKm(t, c) - z.depthKm)).toBeLessThan(1e-6 * z.depthKm);
      // any small step away brings some point closer
      for (let b = 0; b < 360; b += 30) expect(nearestKm(pts, step(c, b, z.depthKm * 1e-3))).toBeLessThan(z.depthKm);
    }
  });

  it('finds the largest empty circle first', () => {
    const rand = rng(2);
    const pts: LatLng[] = [];
    for (let i = 0; i < 300; i++) pts.push(uniform(rand));
    const [top] = findDeadzones(buildRadiusGraph(pts.flat()), 5);
    let sampled = 0;
    for (const p of fibonacci(20000)) sampled = Math.max(sampled, nearestKm(pts, p));
    expect(top.depthKm).toBeGreaterThanOrEqual(sampled - 1e-6);
    expect(top.depthKm - sampled).toBeLessThan(100); // grid spacing ~160 km
    expect(top.parent).toBe(-1);
    expect(top.saddleKm).toBe(0);
  });

  it('ranks separate gaps by persistence and keeps the merge tree consistent', () => {
    const inCap = (p: LatLng, c: LatLng, deg: number) => distKm(p, c) < deg * DEG * R;
    const capA: LatLng = [0, 0];
    const capB: LatLng = [30, 120];
    const pts = fibonacci(3000).filter((p) => !inCap(p, capA, 25) && !inCap(p, capB, 12));
    const zones = findDeadzones(buildRadiusGraph(pts.flat()), 200);
    expect(distKm([zones[0].lat, zones[0].lng], capA)).toBeLessThan(500);
    expect(distKm([zones[1].lat, zones[1].lng], capB)).toBeLessThan(500);
    expect(zones[1].parent).toBe(0);
    // the rest of the sphere is evenly covered: every other bump is small
    for (const z of zones.slice(2)) expect(z.persistenceKm).toBeLessThan(zones[1].persistenceKm / 3);
    zones.forEach((z) => {
      expect(z.saddleKm).toBeLessThan(z.depthKm);
      if (z.parent >= 0) expect(zones[z.parent].persistenceKm).toBeGreaterThanOrEqual(z.persistenceKm);
    });
  });

  it('outlines a region from its local points exactly as from all of them', () => {
    const rand = rng(4);
    const pts: LatLng[] = [];
    for (let i = 0; i < 1500; i++) pts.push(uniform(rand));
    const g = buildRadiusGraph(pts.flat());
    const field = buildVoronoiField(g);
    const zones = findDeadzones(g, 12, field);
    const inside = (geo: RadiusGeometry, lng: number, lat: number) => {
      let hit = false;
      for (let r = 0; r < geo.rings.length / 2; r++) {
        const s = 2 * geo.rings[2 * r];
        if (pointInRing(lng, lat, geo.coords, s, s + 2 * geo.rings[2 * r + 1])) hit = !hit;
      }
      return hit;
    };
    for (const z of zones) {
      const level = z.saddleKm + 0.5 * z.persistenceKm;
      const sites = regionSites(field, g, z.face, level);
      expect(sites.length).toBeLessThan(g.n / 2);
      const local = radiusContours(buildRadiusGraph(sites.flatMap((i) => [Math.asin(g.z[i]) / DEG, Math.atan2(g.y[i], g.x[i]) / DEG])), level, {
        invert: true,
      });
      const mine = keepPolygonsContaining(local, [[z.lng, z.lat]]);
      const whole = keepPolygonsContaining(radiusContours(g, level, { invert: true }), [[z.lng, z.lat]]);
      expect(mine.polygons.length / 2).toBe(1);
      expect(inside(mine, z.lng, z.lat)).toBe(true);
      // same region, probed around the centre
      for (let k = 0; k < 200; k++) {
        const p = step([z.lat, z.lng], rand() * 360, rand() * z.depthKm * 1.5);
        const d = nearestKm(pts, p);
        if (Math.abs(d - level) < level * 0.01) continue;
        expect(inside(mine, p[1], p[0])).toBe(inside(whole, p[1], p[0]));
      }
    }
  });

  it('handles tiny inputs', () => {
    expect(findDeadzones(buildRadiusGraph([0, 0]))).toEqual([]);
    const three = findDeadzones(buildRadiusGraph([0, 0, 0, 10, 10, 5]));
    expect(three.length).toBeGreaterThan(0);
    // the far side of the world is the deepest
    expect(three[0].depthKm).toBeGreaterThan(15000);
  });
});
