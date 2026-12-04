import { describe, expect, it } from 'vitest';
import { getDistance } from './calculations';
import { circleRing, circleSegments } from './circle-ring';
import { runCircleRingScript } from './circle-ring.golden.test-utils';

// Recorded from three reference copies (circle-ring.golden.test-utils.ts says how).
const GOLDEN = {
  segments: [4060, 'lmkpofofdmpefmedjeohhfaeemppbdgmkppdakcdplidmhkopoapednfgjeoncdi'],
  rings: [312, 'hgenphplifmphfpbhpecooaicphbnoolfbbneoajplecnenadkgacjlpmdplgoff'],
};

describe('circleSegments', () => {
  it('gives 8 segments per 50 km, rounded, between 64 and 256', () => {
    expect(circleSegments(0)).toBe(64);
    expect(circleSegments(-100)).toBe(64);
    expect(circleSegments(424)).toBe(64);
    expect(circleSegments(425)).toBe(72);
    expect(circleSegments(1000)).toBe(160);
    expect(circleSegments(1574)).toBe(248);
    expect(circleSegments(1575)).toBe(256);
    expect(circleSegments(1e6)).toBe(256);
    expect(circleSegments(Number.NaN)).toBeNaN();
  });
});

describe('circleRing', () => {
  it('closes a ring of equal chords at the radius, from due south round through the west', () => {
    const center = { lat: 10, lng: 20 };
    const ring = circleRing(center, 100);
    expect(ring).toHaveLength(64);
    for (const [i, chord] of ring.entries()) {
      expect(getDistance(center, chord.start)).toBeCloseTo(100, 6);
      // Each chord starts where the previous one ended (the ends are computed apart).
      const prev = ring[(i + ring.length - 1) % ring.length].end;
      expect(chord.start.lat).toBeCloseTo(prev.lat, 9);
      expect(chord.start.lng).toBeCloseTo(prev.lng, 9);
    }
    expect(ring[0].start.lat).toBeLessThan(center.lat);
    expect(ring[16].start.lng).toBeLessThan(center.lng);
    expect(ring[32].start.lat).toBeGreaterThan(center.lat);
  });

  it('draws whatever the radius, with no check: 64 points on the centre for 0', () => {
    const ring = circleRing({ lat: 1, lng: 2 }, 0);
    expect(ring).toHaveLength(64);
    expect(ring[5].start.lat).toBeCloseTo(1, 12);
    expect(circleRing({ lat: 1, lng: 2 }, Number.NaN)).toEqual([]);
  });

  it('gives 256 chords for the largest rings', () => {
    expect(circleRing({ lat: 0, lng: 0 }, 5000)).toHaveLength(256);
  });
});

describe('circleRing against the recorded maps', () => {
  it('gives every radius the same segment count, and every ring the same chords, to the bit', () => {
    expect(runCircleRingScript({ circleSegments, circleRing })).toEqual(GOLDEN);
  });
});
