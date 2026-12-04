import { describe, it, expect } from 'vitest';
import { buildLandPool, simulateUnderRule, type LandPool } from './simulate';
import { CONTINENTS, type Continent, type ContinentIndex } from './continents';

/**
 * A toy world: six equal 60°-wide bands of "land" between 45°S and 45°N, so the
 * uniform-over-land shares are exactly 1/6 each and any departure the simulation
 * produces is the exclusion rule's doing, not the geometry's.
 */
const bandIndex = (): ContinentIndex => ({
  model: 'split',
  areaKm2: Object.fromEntries(CONTINENTS.map((c) => [c, 1])) as Record<Continent, number>,
  population: Object.fromEntries(CONTINENTS.map((c) => [c, 1])) as Record<Continent, number>,
  at: () => null,
  strictAt: (lng, lat) => {
    if (lat < -45 || lat > 45) return null;
    return CONTINENTS[Math.min(CONTINENTS.length - 1, Math.floor((lng + 180) / 60))];
  },
  shares: () => CONTINENTS.map(() => 1 / CONTINENTS.length),
  featuresOf: () => [],
  hemispheres: { north: 0.5, east: 0.5 },
});

let cached: LandPool | null = null;
async function pool(): Promise<LandPool> {
  if (!cached) cached = await buildLandPool(bandIndex(), 4000, 1234);
  return cached;
}

describe('buildLandPool', () => {
  it('only keeps land, and samples it evenly', async () => {
    const p = await pool();
    expect(p.size).toBe(4000);
    expect(p.shares.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 10);
    // Six equal bands — every share should land near a sixth.
    for (const share of p.shares) {
      expect(share).toBeGreaterThan(0.14);
      expect(share).toBeLessThan(0.19);
    }
    for (let i = 0; i < p.size; i++) {
      expect(Math.abs(p.lat[i])).toBeLessThanOrEqual(45);
    }
  });

  it('samples the sphere, not the latitude line', async () => {
    // Uniform-in-latitude sampling would put half the points beyond ±22.5°;
    // uniform-on-sphere puts ~54% of a ±45° band inside ±22.5°.
    const p = await pool();
    let inner = 0;
    for (let i = 0; i < p.size; i++) if (Math.abs(p.lat[i]) <= 22.5) inner++;
    const fraction = inner / p.size;
    expect(fraction).toBeGreaterThan(0.5);
    expect(fraction).toBeLessThan(0.58);
  });

  it('is reproducible for a seed', async () => {
    const a = await buildLandPool(bandIndex(), 300, 99);
    const b = await buildLandPool(bandIndex(), 300, 99);
    expect(Array.from(a.lat)).toEqual(Array.from(b.lat));
    expect(a.shares).toEqual(b.shares);
  });
});

describe('buildLandPool — area-weighted path', () => {
  /** A lat/lng rectangle as a GeoJSON polygon. */
  const box = (minLng: number, minLat: number, maxLng: number, maxLat: number): GeoJSON.Feature => ({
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
  });

  /** Africa gets three times Asia's area, straddling the equator evenly. */
  const boxed: ContinentIndex = {
    ...bandIndex(),
    // Must never be consulted: the weighted path knows the continent already.
    strictAt: () => {
      throw new Error('fell back to global rejection');
    },
    featuresOf: (continent) => {
      if (continent === 'Africa') return [box(-120, -30, -30, 30)];
      if (continent === 'Asia') return [box(30, -10, 60, 20)];
      return [];
    },
  };

  it('reproduces the true area split without touching the fallback', async () => {
    const p = await buildLandPool(boxed, 4000, 2024);
    expect(p.size).toBe(4000);
    const africa = p.shares[CONTINENTS.indexOf('Africa')];
    const asia = p.shares[CONTINENTS.indexOf('Asia')];
    expect(africa + asia).toBeCloseTo(1, 10);
    // Geodesic areas: 90°×60° straddling the equator vs 30°×30° near it.
    // Africa should dominate by roughly six to one.
    expect(africa / asia).toBeGreaterThan(4);
    expect(africa / asia).toBeLessThan(9);
  });

  it('weights by area alone, not by how well a shape fills its box', async () => {
    // Asia is one compact block. Africa is four small islands spread across a
    // box 20× their combined area — the same total area, a dreadful dartboard.
    // Re-picking the shape on every miss (the bug this guards) weights each by
    // area × fill and hands Asia four fifths of the draw.
    const sprawl: ContinentIndex = {
      ...bandIndex(),
      strictAt: () => {
        throw new Error('fell back to global rejection');
      },
      featuresOf: (continent) => {
        if (continent === 'Asia') return [box(0, -2, 20, 2)];
        if (continent === 'Africa') {
          return [
            {
              type: 'Feature',
              properties: {},
              geometry: {
                type: 'MultiPolygon',
                coordinates: [
                  [
                    [
                      [-100, -1],
                      [-95, -1],
                      [-95, 1],
                      [-100, 1],
                      [-100, -1],
                    ],
                  ],
                  [
                    [
                      [-60, -1],
                      [-55, -1],
                      [-55, 1],
                      [-60, 1],
                      [-60, -1],
                    ],
                  ],
                  [
                    [
                      [-20, -1],
                      [-15, -1],
                      [-15, 1],
                      [-20, 1],
                      [-20, -1],
                    ],
                  ],
                  [
                    [
                      [20, -1],
                      [25, -1],
                      [25, 1],
                      [20, 1],
                      [20, -1],
                    ],
                  ],
                ],
              },
            } as GeoJSON.Feature,
          ];
        }
        return [];
      },
    };
    const p = await buildLandPool(sprawl, 4000, 314);
    const africa = p.shares[CONTINENTS.indexOf('Africa')];
    const asia = p.shares[CONTINENTS.indexOf('Asia')];
    // Areas are 4 × (5°×2°) = 40 against 20°×4° = 80, so Africa is owed a
    // third. Weighting by area × fill would leave it under a tenth: its
    // islands occupy 16% of their shared bounding box, Asia's block 100%.
    expect(africa).toBeGreaterThan(0.3);
    expect(africa).toBeLessThan(0.37);
    expect(asia).toBeGreaterThan(0.63);
  });

  it('keeps every point inside its polygon', async () => {
    const p = await buildLandPool(boxed, 1500, 77);
    const africa = CONTINENTS.indexOf('Africa');
    for (let i = 0; i < p.size; i++) {
      if (p.continent[i] === africa) {
        expect(p.lng[i]).toBeGreaterThanOrEqual(-120);
        expect(p.lng[i]).toBeLessThanOrEqual(-30);
        expect(Math.abs(p.lat[i])).toBeLessThanOrEqual(30);
      } else {
        expect(p.lng[i]).toBeGreaterThanOrEqual(30);
        expect(p.lng[i]).toBeLessThanOrEqual(60);
      }
    }
  });

  it('samples in sin(latitude), so a box is not pole-heavy', async () => {
    // One box spanning 0–60°N. A degree of latitude near 60°N covers less
    // ground than one at the equator, so area-uniform sampling puts
    // sin30°/sin60° = 57.7% of its points below 30°N. Sampling latitude
    // uniformly — the tempting shortcut — would put exactly 50% there and
    // quietly inflate every high-latitude continent.
    const northern: ContinentIndex = {
      ...boxed,
      featuresOf: (c) => (c === 'Africa' ? [box(-10, 0, 10, 60)] : []),
    };
    const p = await buildLandPool(northern, 5000, 5);
    let below = 0;
    for (let i = 0; i < p.size; i++) if (p.lat[i] < 30) below++;
    const fraction = below / p.size;
    expect(fraction).toBeGreaterThan(0.555);
    expect(fraction).toBeLessThan(0.6);
    // The median sits at asin(sin60°/2) ≈ 25.7°, not at the midpoint 30°.
    const sorted = Array.from(p.lat.slice(0, p.size)).sort((a, b) => a - b);
    expect(sorted[Math.floor(p.size / 2)]).toBeGreaterThan(24);
    expect(sorted[Math.floor(p.size / 2)]).toBeLessThan(27.5);
  });
});

describe('simulateUnderRule', () => {
  it('reproduces the uniform shares when the rule constrains nothing', async () => {
    const p = await pool();
    const result = await simulateUnderRule(p, {
      n: 40,
      radii: [0],
      lapseRate: 0,
      runs: 400,
      seed: 7,
    });
    expect(result.shares.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 10);
    for (let i = 0; i < CONTINENTS.length; i++) {
      expect(Math.abs(result.shares[i] - p.shares[i])).toBeLessThan(0.02);
    }
  });

  it('hands isolated landmasses more than their area — the page’s whole claim', async () => {
    // An equatorial strip with one huge continent and one small far-off island.
    // Six identical bands can't show this: a symmetric world gives the rule
    // nothing to favour. Asymmetry is exactly where the effect lives.
    const lopsided: ContinentIndex = {
      ...bandIndex(),
      strictAt: (lng, lat) => {
        if (lat < -10 || lat > 10) return null;
        if (lng >= -180 && lng < -60) return 'Africa'; // 120° wide
        if (lng >= 0 && lng < 10) return 'Oceania'; // 10° wide, isolated
        return null;
      },
    };
    const p = await buildLandPool(lopsided, 6000, 42);
    const africa = CONTINENTS.indexOf('Africa');
    const oceania = CONTINENTS.indexOf('Oceania');
    // By area alone the island is worth about 1 round in 13.
    expect(p.shares[oceania]).toBeGreaterThan(0.05);
    expect(p.shares[oceania]).toBeLessThan(0.11);

    // ~6 000 km ≈ 54° at the equator: from the island every mainland point
    // qualifies, but from the mainland much of the mainland doesn't.
    const result = await simulateUnderRule(p, {
      n: 60,
      radii: [6000],
      lapseRate: 0,
      runs: 600,
      seed: 8,
    });
    expect(result.shares[oceania]).toBeGreaterThan(p.shares[oceania] + 0.03);
    expect(result.shares[africa]).toBeLessThan(p.shares[africa]);
    expect(result.shares.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 10);
    expect(result.uniformShares).toEqual(p.shares);
  });

  it('produces the right number of rounds per run', async () => {
    const p = await pool();
    const runs = 50;
    const n = 25;
    const result = await simulateUnderRule(p, { n, radii: [5000], lapseRate: 0, runs, seed: 3 });
    expect(result.counts).toHaveLength(runs * CONTINENTS.length);
    for (let run = 0; run < runs; run++) {
      let total = 0;
      for (let c = 0; c < CONTINENTS.length; c++) total += result.counts[run * CONTINENTS.length + c];
      expect(total, `run ${run}`).toBe(n);
    }
  });

  it('is reproducible for a seed and moves with it', async () => {
    const p = await pool();
    const opts = { n: 20, radii: [5000], lapseRate: 0, runs: 60, seed: 11 };
    const a = await simulateUnderRule(p, opts);
    const b = await simulateUnderRule(p, opts);
    const c = await simulateUnderRule(p, { ...opts, seed: 12 });
    expect(Array.from(a.counts)).toEqual(Array.from(b.counts));
    expect(Array.from(a.counts)).not.toEqual(Array.from(c.counts));
  });

  it('survives a radius nothing can satisfy', async () => {
    const p = await pool();
    // 25 000 km is more than half the globe's circumference — no pair qualifies.
    const result = await simulateUnderRule(p, {
      n: 12,
      radii: [25000],
      lapseRate: 0,
      runs: 30,
      seed: 5,
    });
    expect(result.strained).toBeGreaterThan(0);
    expect(result.shares.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 10);
  });

  it('lapses at the rate it is told to', async () => {
    const p = await pool();
    // With every step lapsing, the constraint never applies and we're back to
    // the uniform shares even under a punishing radius.
    const result = await simulateUnderRule(p, {
      n: 40,
      radii: [15000],
      lapseRate: 1,
      runs: 400,
      seed: 6,
    });
    for (let i = 0; i < CONTINENTS.length; i++) {
      expect(Math.abs(result.shares[i] - p.shares[i])).toBeLessThan(0.02);
    }
    expect(result.strained).toBe(0);
  });
});
