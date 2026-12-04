import { describe, it, expect } from 'vitest';
import { greatCircleSegments } from './great-circle';
import type { Coordinate } from './types';

/**
 * Largest longitude gap between adjacent vertices within any single segment.
 * Optionally restricted to the visible Web-Mercator band (|lat| ≤ 85°): a great
 * circle passing exactly over a pole has an irreducible longitude discontinuity
 * at the pole itself (lat ≈ 90°), which is off-screen and harmless.
 */
function maxInternalLngJump(segments: [number, number][][], visibleOnly = false): number {
  let max = 0;
  for (const seg of segments) {
    for (let i = 1; i < seg.length; i++) {
      if (visibleOnly && (Math.abs(seg[i][1]) > 85 || Math.abs(seg[i - 1][1]) > 85)) continue;
      max = Math.max(max, Math.abs(seg[i][0] - seg[i - 1][0]));
    }
  }
  return max;
}

function allLngsNormalized(segments: [number, number][][]): boolean {
  return segments.every((seg) => seg.every(([lng]) => lng >= -180 && lng <= 180));
}

describe('greatCircleSegments', () => {
  it('keeps every vertex within the normalized longitude range', () => {
    const segs = greatCircleSegments({ lat: 10, lng: 170 }, { lat: 10, lng: -170 });
    expect(allLngsNormalized(segs)).toBe(true);
  });

  it('splits an antimeridian crossing into two segments', () => {
    const segs = greatCircleSegments({ lat: 5, lng: 175 }, { lat: 5, lng: -175 });
    expect(segs.length).toBe(2);
    // No segment should contain a >180° jump (that would draw the long way around).
    expect(maxInternalLngJump(segs)).toBeLessThanOrEqual(180);
  });

  it('does not emit unnormalized longitudes for an equator-crossing line target', () => {
    // Regression: the previous turf/constant-bearing tessellation emitted a single
    // unsplit polyline with longitudes running past ±180 (e.g. 165 → 195). MapLibre
    // then wrapped those vertices and drew the line the long way around the equator.
    const segs = greatCircleSegments({ lat: 1, lng: 165 }, { lat: -1, lng: -165 });
    expect(allLngsNormalized(segs)).toBe(true);
    expect(segs.length).toBe(2);
    expect(maxInternalLngJump(segs)).toBeLessThanOrEqual(180);
  });

  it('does not streak across the map for arcs passing near a pole', () => {
    // These great circles pass close to the North Pole; longitude sweeps fast at
    // the closest approach. Before the longitude-gap subdivision these produced
    // internal jumps of up to 180° (a line straight across the map). The last
    // case crosses essentially over the pole (longitudes ~180° apart) — its only
    // large jump is at lat ≈ 90°, above the visible Mercator band.
    const cases: [Coordinate, Coordinate][] = [
      [
        { lat: 89, lng: 92 },
        { lat: 75, lng: -88 },
      ],
      [
        { lat: 78, lng: -111 },
        { lat: 84, lng: 69 },
      ],
      [
        { lat: 70, lng: 0 },
        { lat: 70, lng: 179 },
      ],
      [
        { lat: 75, lng: 92 },
        { lat: 75, lng: -88 },
      ],
    ];
    for (const [a, b] of cases) {
      const segs = greatCircleSegments(a, b, { minPoints: 50 });
      // A few degrees of slack over the 2° subdivision threshold.
      expect(maxInternalLngJump(segs, true)).toBeLessThan(5);
    }
  });

  it('handles coincident endpoints without drawing across the antimeridian', () => {
    // A degenerate near-zero arc whose endpoints straddle ±180 must still split.
    const segs = greatCircleSegments({ lat: 0, lng: 179.999 }, { lat: 0, lng: -179.999 });
    expect(allLngsNormalized(segs)).toBe(true);
    expect(maxInternalLngJump(segs)).toBeLessThanOrEqual(180);
  });

  it('stays cheap for ordinary mid-latitude arcs', () => {
    const segs = greatCircleSegments({ lat: 40, lng: -3 }, { lat: 48, lng: 2 }, { minPoints: 50 });
    const total = segs.reduce((n, s) => n + s.length, 0);
    expect(total).toBeLessThan(80);
    expect(maxInternalLngJump(segs)).toBeLessThan(2);
  });
});
