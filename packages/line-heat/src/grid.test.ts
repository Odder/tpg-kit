import { describe, it, expect } from 'vitest';
import { getDistanceToLineSegment } from '@tpg-kit/geo';
import {
  addRound,
  cellAt,
  cellCentres,
  depositSegment,
  emptySums,
  fieldContext,
  gridFor,
  nearestField,
  nearestKm,
  prepareSegment,
  WITHIN_KM,
  type HeatGrid,
} from './grid';

/** A seeded uniform rng (mulberry32), so failures reproduce. */
function rng(seed: number) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const europe: HeatGrid = gridFor({ west: -25, south: 34, east: 62, north: 82 });

describe('gridFor', () => {
  it('picks the finest nice step under the cell budget', () => {
    expect(europe.step).toBe(0.2);
    expect(europe.cols * europe.rows).toBeLessThanOrEqual(120_000);
    expect(cellAt(europe, 34.1, -24.9)).toBe(0);
    expect(cellAt(europe, 90, 0)).toBe(-1);
  });
});

describe('depositSegment', () => {
  it('deposits the whole arc length', () => {
    const acc = new Float64Array(europe.cols * europe.rows);
    const a = { lat: 38.7, lng: -9.1 },
      b = { lat: 55.75, lng: 37.6 };
    depositSegment(europe, acc, a, b, 5, rng(1));
    const total = acc.reduce((s, x) => s + x, 0);
    const exact = getDistanceToLineSegment(b, a, a).distance; // a degenerate segment: B to A
    expect(total).toBeCloseTo(exact, 6);
  });

  it('splits a step across a cell edge in proportion, on average', () => {
    // A meridian segment from 50.05 to 50.35: 0.15° in the cell [50.0, 50.2), 0.15° in [50.2, 50.4).
    const g: HeatGrid = { west: 10, south: 50, step: 0.2, cols: 1, rows: 2 };
    const acc = new Float64Array(2);
    const r = rng(7);
    for (let i = 0; i < 20_000; i++) depositSegment(g, acc, { lat: 50.05, lng: 10.1 }, { lat: 50.35, lng: 10.1 }, 25, r);
    expect(acc[0] / (acc[0] + acc[1])).toBeCloseTo(0.5, 2);
  });
});

describe('nearestKm', () => {
  it('matches the scoring engine for points on, off and beyond the arc', () => {
    const r = rng(3);
    const g = gridFor({ west: -20, south: 30, east: 40, north: 70 });
    const centres = cellCentres(g);
    for (let k = 0; k < 40; k++) {
      const a = { lat: 30 + 40 * r(), lng: -20 + 60 * r() };
      const b = { lat: 30 + 40 * r(), lng: -20 + 60 * r() };
      const seg = prepareSegment(a, b);
      for (let j = 0; j < 25; j++) {
        const i = Math.floor(r() * g.cols * g.rows);
        const row = Math.floor(i / g.cols),
          col = i % g.cols;
        const p = { lat: g.south + (row + 0.5) * g.step, lng: g.west + (col + 0.5) * g.step };
        expect(nearestKm(centres, i, [seg])).toBeCloseTo(getDistanceToLineSegment(p, a, b).distance, 3);
      }
    }
  });
});

describe('nearestField', () => {
  it('prunes to the same distances as brute force', () => {
    const r = rng(11);
    const g = gridFor({ west: -25, south: 34, east: 62, north: 82 });
    const field = fieldContext(g);
    const segs = Array.from({ length: 60 }, () => prepareSegment({ lat: 35 + 45 * r(), lng: -24 + 84 * r() }, { lat: 35 + 45 * r(), lng: -24 + 84 * r() }));
    nearestField(g, field.centres, field.plan, segs, field.dist);
    for (let j = 0; j < 3000; j++) {
      const i = Math.floor(r() * g.cols * g.rows);
      expect(field.dist[i]).toBeCloseTo(nearestKm(field.centres, i, segs), 9);
    }
  });
});

describe('addRound', () => {
  it('counts a chained wrapped pair as one line with two ends', () => {
    const g = gridFor({ west: 0, south: 40, east: 10, north: 50 });
    const sums = emptySums(g);
    const mid = { lat: 45.025, lng: 5.025 }; // a cell centre (step 0.05)
    addRound(
      g,
      sums,
      [
        { coord: { lat: 41, lng: 1 }, lineEnd: mid },
        { coord: mid, lineEnd: { lat: 49, lng: 9 } },
      ],
      1,
      fieldContext(g),
      5,
      rng(2),
    );
    expect(sums.rounds).toBe(1);
    expect(sums.lines).toBe(1);
    expect(sums.ends.reduce((s, x) => s + x, 0)).toBe(2);
    // The centre of the cell on the line is within every threshold.
    const n = g.cols * g.rows;
    const on = cellAt(g, mid.lat, mid.lng);
    for (let k = 0; k < WITHIN_KM.length; k++) expect(sums.within[k * n + on]).toBe(1);
  });
});
