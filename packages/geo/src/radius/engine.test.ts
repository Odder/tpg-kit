import { describe, expect, it } from 'vitest';
import { buildRadiusGraph, keepPolygonsContaining, pointInRing, radiusContours, type RadiusGeometry } from './engine';

const R = 6371.0088;
const DEG = Math.PI / 180;

type LatLng = [number, number];

function graphOf(points: LatLng[]) {
  return buildRadiusGraph(points.flat());
}

function distKm(a: LatLng, b: LatLng): number {
  const [la1, lo1] = [a[0] * DEG, a[1] * DEG];
  const [la2, lo2] = [b[0] * DEG, b[1] * DEG];
  const h = Math.sin((la2 - la1) / 2) ** 2 + Math.cos(la1) * Math.cos(la2) * Math.sin((lo2 - lo1) / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

function nearestKm(points: LatLng[], p: LatLng): number {
  let best = Infinity;
  for (const q of points) best = Math.min(best, distKm(q, p));
  return best;
}

/** Even-odd over every polygon ring — polygons are disjoint, holes nest. */
function insideFill(g: RadiusGeometry, lng: number, lat: number): boolean {
  let inside = false;
  for (let p = 0; p < g.polygons.length; p += 2) {
    for (let r = g.polygons[p]; r < g.polygons[p] + g.polygons[p + 1]; r++) {
      const start = g.rings[2 * r];
      const count = g.rings[2 * r + 1];
      if (pointInRing(lng, lat, g.coords, 2 * start, 2 * (start + count))) inside = !inside;
    }
  }
  return inside;
}

/** Vertices that are real outline: stroked polygons' rings + lines. */
function outlineVertices(g: RadiusGeometry): LatLng[] {
  const out: LatLng[] = [];
  const take = (start: number, count: number) => {
    for (let k = start; k < start + count; k++) out.push([g.coords[2 * k + 1], g.coords[2 * k]]);
  };
  for (let p = 0; p < g.polygons.length / 2; p++) {
    if (!g.stroked[p]) continue;
    for (let r = g.polygons[2 * p]; r < g.polygons[2 * p] + g.polygons[2 * p + 1]; r++) take(g.rings[2 * r], g.rings[2 * r + 1]);
  }
  for (let l = 0; l < g.lines.length; l += 2) take(g.lines[l], g.lines[l + 1]);
  return out;
}

/** Deterministic PRNG so failures reproduce. */
function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function uniformSphere(rand: () => number): LatLng {
  const lat = Math.asin(2 * rand() - 1) / DEG;
  const lng = rand() * 360 - 180;
  return [lat, lng];
}

function cluster(rand: () => number, center: LatLng, spreadDeg: number, count: number): LatLng[] {
  const out: LatLng[] = [];
  for (let i = 0; i < count; i++) {
    const lat = Math.max(-89.9, Math.min(89.9, center[0] + (rand() - 0.5) * 2 * spreadDeg));
    let lng = center[1] + ((rand() - 0.5) * 2 * spreadDeg) / Math.max(0.2, Math.cos(center[0] * DEG));
    lng = ((((lng + 180) % 360) + 360) % 360) - 180;
    out.push([lat, lng]);
  }
  return out;
}

/** The membership check: fill says inside ⇔ nearest point within r. */
function expectMembership(points: LatLng[], radiusKm: number, probes: LatLng[], g: RadiusGeometry) {
  const tol = radiusKm * 0.005 + 0.0005;
  let checked = 0;
  const wrong: string[] = [];
  for (const p of probes) {
    const d = nearestKm(points, p);
    if (Math.abs(d - radiusKm) < tol) continue; // on the polygonal outline's skin
    checked++;
    if (insideFill(g, p[1], p[0]) !== d < radiusKm) wrong.push(`${p[0].toFixed(3)},${p[1].toFixed(3)} d=${d.toFixed(1)}`);
  }
  expect(wrong).toEqual([]);
  expect(checked).toBeGreaterThan(probes.length / 2);
}

function expectOnLevelSet(points: LatLng[], radiusKm: number, g: RadiusGeometry) {
  const verts = outlineVertices(g);
  expect(verts.length).toBeGreaterThan(0);
  for (const v of verts) expect(Math.abs(nearestKm(points, v) - radiusKm)).toBeLessThan(1e-6 * Math.max(1, radiusKm));
}

function probesNear(rand: () => number, points: LatLng[], spreadDeg: number, count: number): LatLng[] {
  const out: LatLng[] = [];
  for (let i = 0; i < count; i++) {
    const base = points[Math.floor(rand() * points.length)];
    out.push(...cluster(rand, base, spreadDeg, 1));
  }
  return out;
}

describe('radius contours', () => {
  it('draws one exact circle around a lone point', () => {
    const pts: LatLng[] = [[48.85, 2.35]];
    const g = radiusContours(graphOf(pts), 100);
    expect(g.polygons.length / 2).toBe(1);
    expect(g.stroked[0]).toBe(1);
    expect(g.polygons[1]).toBe(1); // no holes
    expectOnLevelSet(pts, 100, g);
  });

  it('merges overlapping circles into one outline on the level set', () => {
    const rand = rng(1);
    const pts = cluster(rand, [50, 10], 4, 600);
    const g = radiusContours(graphOf(pts), 60);
    expectOnLevelSet(pts, 60, g);
    expectMembership(pts, 60, probesNear(rand, pts, 2, 3000), g);
  });

  it('keeps far-apart groups as separate polygons', () => {
    const pts: LatLng[] = [
      [40, -3],
      [40.3, -3.2],
      [-33.9, 151.2],
      [-33.8, 151.0],
    ];
    const g = radiusContours(graphOf(pts), 50);
    expect(g.polygons.length / 2).toBe(2);
    expectOnLevelSet(pts, 50, g);
  });

  it('collapses duplicates', () => {
    const pts: LatLng[] = [
      [10, 10],
      [10, 10],
      [10, 10],
      [10.5, 10.5],
    ];
    const graph = graphOf(pts);
    expect(graph.n).toBe(2);
    const g = radiusContours(graph, 100);
    expect(g.polygons.length / 2).toBe(1);
    expectOnLevelSet(pts, 100, g);
  });

  it('leaves a hole where a ring of circles does not reach the middle', () => {
    const pts: LatLng[] = [];
    for (let k = 0; k < 24; k++) pts.push([45 + 3 * Math.sin((k / 24) * 2 * Math.PI), 10 + 4.2 * Math.cos((k / 24) * 2 * Math.PI)]);
    const g = radiusContours(graphOf(pts), 60);
    expect(g.polygons.length / 2).toBe(1);
    expect(g.polygons[1]).toBe(2); // exterior + one hole
    expect(insideFill(g, 10, 45)).toBe(false); // the middle
    expectOnLevelSet(pts, 60, g);
    expectMembership(pts, 60, probesNear(rng(2), pts, 3, 2000), g);
  });

  it('handles a union straddling the antimeridian', () => {
    const rand = rng(3);
    const pts = cluster(rand, [-17, 180], 3, 300);
    const g = radiusContours(graphOf(pts), 150);
    expectOnLevelSet(pts, 150, g);
    expectMembership(pts, 150, probesNear(rand, pts, 3, 3000), g);
  });

  it('caps a pole the union covers', () => {
    const pts: LatLng[] = [];
    for (let lng = -180; lng < 180; lng += 20) pts.push([80, lng]);
    const g = radiusContours(graphOf(pts), 1500);
    expect(insideFill(g, 0, 89.9)).toBe(true);
    expect(insideFill(g, 123, 89.9)).toBe(true);
    expectOnLevelSet(pts, 1500, g);
    expectMembership(pts, 1500, probesNear(rng(4), pts, 25, 3000), g);
  });

  it('makes a band round the globe without capping the pole', () => {
    const pts: LatLng[] = [];
    for (let lng = -180; lng < 180; lng += 2) pts.push([60, lng]);
    const g = radiusContours(graphOf(pts), 250);
    expect(insideFill(g, 0, 60)).toBe(true);
    expect(insideFill(g, 179.99, 60)).toBe(true);
    expect(insideFill(g, 0, 89)).toBe(false);
    expect(insideFill(g, 0, 40)).toBe(false);
    expectOnLevelSet(pts, 250, g);
    expectMembership(pts, 250, probesNear(rng(5), pts, 6, 3000), g);
  });

  it('covers most of the world with big circles, leaving honest holes', () => {
    const rand = rng(6);
    const pts: LatLng[] = [];
    for (let i = 0; i < 300; i++) pts.push(uniformSphere(rand));
    const g = radiusContours(graphOf(pts), 1500);
    expectOnLevelSet(pts, 1500, g);
    const probes: LatLng[] = [];
    for (let i = 0; i < 4000; i++) probes.push(uniformSphere(rand));
    expectMembership(pts, 1500, probes, g);
  });

  it('handles circles bigger than a hemisphere', () => {
    const pts: LatLng[] = [
      [0, 0],
      [10, 20],
      [-30, 100],
    ];
    const g = radiusContours(graphOf(pts), 12000);
    const rand = rng(7);
    const probes: LatLng[] = [];
    for (let i = 0; i < 3000; i++) probes.push(uniformSphere(rand));
    expectMembership(pts, 12000, probes, g);
  });

  it('covers the whole world past half the circumference', () => {
    const g = radiusContours(graphOf([[0, 0]]), 20100);
    expect(insideFill(g, 179, 0)).toBe(true);
    expect(insideFill(g, 0, 0)).toBe(true);
  });

  it('works at street scale', () => {
    const rand = rng(8);
    const pts = cluster(rand, [35.68, 139.76], 0.01, 200);
    const g = radiusContours(graphOf(pts), 0.05);
    expectOnLevelSet(pts, 0.05, g);
    expectMembership(pts, 0.05, probesNear(rand, pts, 0.001, 2000), g);
  });

  it('copes with every point on one great circle', () => {
    const pts: LatLng[] = [];
    for (let lng = -170; lng <= 170; lng += 10) pts.push([0, lng]);
    const g = radiusContours(graphOf(pts), 600);
    expectOnLevelSet(pts, 600, g);
    expectMembership(pts, 600, probesNear(rng(9), pts, 8, 2000), g);
  });

  it('inverts to everywhere farther than the radius', () => {
    const rand = rng(11);
    const clustered = cluster(rand, [50, 10], 6, 400);
    const band: LatLng[] = [];
    for (let lng = -180; lng < 180; lng += 2) band.push([60, lng]);
    const world: LatLng[] = [];
    for (let i = 0; i < 300; i++) world.push(uniformSphere(rand));
    for (const [pts, r] of [
      [clustered, 60],
      [band, 250],
      [world, 1500],
    ] as [LatLng[], number][]) {
      const g = radiusContours(graphOf(pts), r, { invert: true });
      const probes = probesNear(rand, pts, 10, 1500);
      for (let i = 0; i < 500; i++) probes.push(uniformSphere(rand));
      const tol = r * 0.005 + 0.0005;
      for (const p of probes) {
        const d = nearestKm(pts, p);
        if (Math.abs(d - r) < tol) continue;
        expect(insideFill(g, p[1], p[0]), `${p} d=${d}`).toBe(d > r);
      }
    }
  });

  it('keeps only the polygons holding given points', () => {
    const pts: LatLng[] = [];
    for (let k = 0; k < 24; k++) pts.push([45 + 3 * Math.sin((k / 24) * 2 * Math.PI), 10 + 4.2 * Math.cos((k / 24) * 2 * Math.PI)]);
    const g = radiusContours(graphOf(pts), 60, { invert: true });
    expect(g.polygons.length / 2).toBe(2); // the ring's middle + the rest of the world
    const middle = keepPolygonsContaining(g, [[10, 45]]);
    expect(middle.polygons.length / 2).toBe(1);
    expect(insideFill(middle, 10, 45)).toBe(true);
    expect(insideFill(middle, 100, 0)).toBe(false);
  });

  it('stays within the vertex budget at scale', () => {
    const rand = rng(10);
    const pts: LatLng[] = [];
    for (let c = 0; c < 40; c++) pts.push(...cluster(rand, uniformSphere(rand), 3, 500));
    const graph = graphOf(pts);
    const g = radiusContours(graph, 40, { budget: 20_000 });
    expect(g.coords.length / 2).toBeLessThan(20_000 * 1.3);
    expectMembership(pts, 40, probesNear(rand, pts, 1, 1500), g);
  });
});
