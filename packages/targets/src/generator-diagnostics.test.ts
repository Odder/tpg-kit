import { describe, it, expect } from 'vitest';
import { generateTargets, GEN_ALGO_V1 } from './generator';
import { createSeededRng, sha256, utf8 } from './seeded-stream.test-utils';
import { distance } from '@tpg-kit/geo';
import type { GenerationSettings } from './types';

const CANBERRA = { lat: -35.28, lng: 149.13 };
const INSIDE_SQ = { lat: 5, lng: 5 };
const OUTSIDE_SQ = { lat: 40, lng: 40 };

function square(minLng: number, minLat: number, maxLng: number, maxLat: number) {
  return {
    type: 'Feature',
    properties: {},
    geometry: {
      type: 'Polygon',
      coordinates: [
        [
          [minLng, minLat],
          [maxLng, minLat],
          [maxLng, maxLat],
          [minLng, maxLat],
          [minLng, minLat],
        ],
      ],
    },
  };
}
const SQUARE = JSON.stringify(square(0, 0, 10, 10));

function settings(overrides: Partial<GenerationSettings> = {}): GenerationSettings {
  return {
    area: 'world',
    countryCodes: [],
    customGeoJson: '',
    customGeoJsonName: '',
    targetMode: 'line',
    targetCount: 2,
    minSeparationKm: 0,
    lineAnchor: 'fixed',
    lineAnchorPoints: [CANBERRA],
    ...overrides,
  };
}

// Fixed-anchor draws dead-end deterministically when a line rule is impossible
// FROM the anchor (the same rule can be perfectly satisfiable in endpoints
// mode). The generator must then name the culprit constraint, not shrug.
describe('fixed-end lines: exhausted draws name the culprit', () => {
  it('in-bounds + anchor inside the area still works', async () => {
    const t = await generateTargets(
      settings({
        area: 'custom',
        customGeoJson: SQUARE,
        lineKeepWithinRegions: true,
        lineAnchorPoints: [INSIDE_SQ],
      }),
    );
    expect(t).toHaveLength(2);
  });

  it('in-bounds + anchor outside the area blames the boundary rule and the anchor', async () => {
    await expect(
      generateTargets(
        settings({
          area: 'custom',
          customGeoJson: SQUARE,
          lineKeepWithinRegions: true,
          lineAnchorPoints: [OUTSIDE_SQ],
        }),
      ),
    ).rejects.toThrow(/keep lines within the boundaries.*fixed anchor outside/);
  }, 30000);

  it('max length the area cannot reach from the anchor blames the ring/area mismatch', async () => {
    // v2 samples the far end ≤500 km from Canberra — never inside the square
    // (~10000 km away), so the diagnosis is "the ring misses the area".
    await expect(
      generateTargets(
        settings({
          area: 'custom',
          customGeoJson: SQUARE,
          maxLineLengthKm: 500,
          lineAnchorPoints: [CANBERRA],
        }),
      ),
    ).rejects.toThrow(/far end inside the area/);
  }, 30000);

  it('min length above max length fails fast with the real fix', async () => {
    await expect(
      generateTargets(
        settings({
          minLineLengthKm: 5000,
          maxLineLengthKm: 500,
        }),
      ),
    ).rejects.toThrow(/minimum line length \(5000 km\) is above the maximum \(500 km\)/);
    // In the host's unit when the page names it; the settings stay in km.
    await expect(generateTargets(settings({ minLineLengthKm: 5000, maxLineLengthKm: 500 }), undefined, { unit: 'miles' })).rejects.toThrow(
      /minimum line length \(3106\.9 mi\) is above the maximum \(310\.7 mi\)/,
    );
  });

  it('min length beyond the full circumference fails fast', async () => {
    await expect(
      generateTargets(
        settings({
          minLineLengthKm: 40031,
        }),
      ),
    ).rejects.toThrow(/full circumference/);
  });

  it('v1 keeps the antipodal ceiling (no wrapping in pinned contracts)', async () => {
    await expect(generateTargets(settings({ minLineLengthKm: 20016 }), undefined, { algo: GEN_ALGO_V1 })).rejects.toThrow(/antipodal maximum/);
  });
});

// Lengths past the antipode wrap the long way round. A wrapped line is emitted
// as TWO chained segments through the path midpoint — an exact decomposition
// the whole pipeline (min-distance scoring, maps, exports) already handles.
describe('wrapped lines (longer than half the circumference)', () => {
  /** Group entries into lines: an entry whose start equals the previous entry's
   *  end is the second half of a wrapped pair. Returns each line's travel km. */
  function lineLengths(entries: { coord: { lat: number; lng: number }; lineEnd?: { lat: number; lng: number } }[]): number[] {
    const out: number[] = [];
    for (let i = 0; i < entries.length; i++) {
      const e = entries[i];
      const next = entries[i + 1];
      const chained = next && next.coord.lat === e.lineEnd!.lat && next.coord.lng === e.lineEnd!.lng;
      if (chained) {
        out.push(distance(e.coord, e.lineEnd!) + distance(next.coord, next.lineEnd!));
        i++;
      } else {
        out.push(distance(e.coord, e.lineEnd!));
      }
    }
    return out;
  }

  it('fixed mode wraps: 25000–30000 km lines as chained pairs from the anchor', async () => {
    const t = await generateTargets(settings({ minLineLengthKm: 25000, maxLineLengthKm: 30000 }));
    expect(t).toHaveLength(4); // 2 lines × 2 segments
    for (let i = 0; i < t.length; i += 2) {
      expect(t[i].coord.lat).toBeCloseTo(CANBERRA.lat, 4); // first half starts at the anchor
      expect(t[i].lineEnd).toEqual(t[i + 1].coord); // halves chain exactly
    }
    for (const len of lineLengths(t)) {
      expect(len).toBeGreaterThanOrEqual(24995); // 6-dp rounding costs metres, not km
      expect(len).toBeLessThanOrEqual(30005);
    }
  });

  it('endpoints mode wraps too', async () => {
    const t = await generateTargets(
      settings({
        lineAnchor: 'endpoints',
        lineAnchorPoints: [],
        minLineLengthKm: 25000,
        maxLineLengthKm: 30000,
      }),
    );
    expect(t).toHaveLength(4);
    for (const len of lineLengths(t)) {
      expect(len).toBeGreaterThanOrEqual(24995);
      expect(len).toBeLessThanOrEqual(30005);
    }
  });

  it('a near-full wrap comes back around to its own start', async () => {
    const t = await generateTargets(
      settings({
        targetCount: 1,
        minLineLengthKm: 39000,
        maxLineLengthKm: 40000,
      }),
    );
    expect(t).toHaveLength(2);
    // The far end sits in the short gap left by the wrap: ≤ ~1030 km from the anchor.
    expect(distance(t[0].coord, t[1].lineEnd!)).toBeLessThanOrEqual(40030 - 39000 + 5);
  });

  it('a band straddling the antipode mixes single and paired entries validly', async () => {
    const t = await generateTargets(
      settings({
        lineAnchor: 'endpoints',
        lineAnchorPoints: [],
        targetCount: 8,
        minLineLengthKm: 15000,
        maxLineLengthKm: 25000,
      }),
    );
    for (const len of lineLengths(t)) {
      expect(len).toBeGreaterThanOrEqual(14995);
      expect(len).toBeLessThanOrEqual(25005);
    }
  });
});

// A tight length band (19999–20000 km ≈ a 1 km ring near the antipode) is
// unhittable by blind rejection sampling — the v2 ring sampler constructs the
// far end at the right distance instead, for endpoints AND fixed anchors.
describe('length-banded line draws (ring sampling)', () => {
  const BAND = { minLineLengthKm: 19999, maxLineLengthKm: 20000 };

  it('endpoints mode generates near-antipodal lines', async () => {
    const t = await generateTargets(settings({ lineAnchor: 'endpoints', lineAnchorPoints: [], ...BAND }));
    expect(t).toHaveLength(2);
    for (const line of t) {
      const len = distance(line.coord, line.lineEnd!);
      expect(len).toBeGreaterThanOrEqual(19999);
      expect(len).toBeLessThanOrEqual(20000);
    }
  });

  it('fixed mode generates near-antipodal lines from the anchor', async () => {
    const t = await generateTargets(settings(BAND));
    expect(t).toHaveLength(2);
    for (const line of t) {
      expect(line.coord.lat).toBeCloseTo(CANBERRA.lat, 4);
      const len = distance(line.coord, line.lineEnd!);
      expect(len).toBeGreaterThanOrEqual(19999);
      expect(len).toBeLessThanOrEqual(20000);
    }
  });

  it('a band whose ring misses the area blames the area, not the length', async () => {
    // Anchor inside the square; a ≥19000 km line ends near its antipode in the
    // Pacific — never inside the square, so the ring sampler can never land.
    await expect(
      generateTargets(
        settings({
          area: 'custom',
          customGeoJson: SQUARE,
          lineAnchorPoints: [INSIDE_SQ],
          minLineLengthKm: 19000,
        }),
      ),
    ).rejects.toThrow(/far end inside the area/);
  }, 30000);

  it('a pole anchor fans out in every direction, not just two meridians', async () => {
    // The general destination formula degenerates at lat ±90 (every bearing
    // collapses onto the ±90° meridians) — the pole limit must spread instead.
    for (const pole of [
      { lat: 90, lng: 0 },
      { lat: -90, lng: 0 },
    ]) {
      const t = await generateTargets(
        settings({
          lineAnchorPoints: [pole],
          targetCount: 16,
          minLineLengthKm: 5000,
          maxLineLengthKm: 6000,
        }),
        undefined,
        { rng: createSeededRng(sha256(utf8('pole-spread'))) },
      );
      const bins = new Set(t.map((x) => Math.floor(((x.lineEnd!.lng + 180) % 360) / 45)));
      expect(bins.size).toBeGreaterThanOrEqual(5); // the bug leaves exactly ≤2 bins
      for (const line of t) {
        const len = distance(line.coord, line.lineEnd!);
        expect(len).toBeGreaterThanOrEqual(5000);
        expect(len).toBeLessThanOrEqual(6000);
      }
    }
  });

  it('pinned v1 contracts still replay pure rejection sampling (and fail on tight bands)', async () => {
    const seed = () => createSeededRng(sha256(utf8('pin-test')));
    // v1: the ring sampler must NOT engage — a tight band exhausts, deterministically.
    await expect(generateTargets(settings(BAND), undefined, { algo: GEN_ALGO_V1, rng: seed() })).rejects.toThrow(/minimum line length/);
    // Same seed, current algo: succeeds via the ring sampler.
    const t = await generateTargets(settings(BAND), undefined, { rng: seed() });
    expect(t).toHaveLength(2);
  }, 30000);
});
