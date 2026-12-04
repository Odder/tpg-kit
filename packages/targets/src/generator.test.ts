import { describe, it, expect } from 'vitest';
import * as turf from '@turf/turf';
import { generateTargets, samplePointPool, countRegionsTouched, computeRegionWeights, lengthOverRegions, GEN_ALGO_V2 } from './generator';
import { customRegions, parseCustomGeoJson } from './areas';
import { createSeededRng, sha256, utf8 } from './seeded-stream.test-utils';
import { distance } from '@tpg-kit/geo';
import type { Coordinate } from '@tpg-kit/base';
import type { GenerationSettings } from './types';

const midpoint = (a: Coordinate, b: Coordinate): Coordinate => {
  const m = turf.midpoint(turf.point([a.lng, a.lat]), turf.point([b.lng, b.lat]));
  return { lat: m.geometry.coordinates[1], lng: m.geometry.coordinates[0] };
};

function settings(overrides: Partial<GenerationSettings> = {}): GenerationSettings {
  return {
    area: 'world',
    countryCodes: [],
    customGeoJson: '',
    customGeoJsonName: '',
    targetMode: 'point',
    targetCount: 1,
    minSeparationKm: 0,
    ...overrides,
  };
}

function square(minLng: number, minLat: number, maxLng: number, maxLat: number): GeoJSON.Feature {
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

/** Two side-by-side squares as one FeatureCollection (regions shape:0, shape:1). */
const TWO_SQUARES = JSON.stringify({
  type: 'FeatureCollection',
  features: [square(0, 0, 10, 10), square(10, 0, 20, 10)],
});

/** Same two squares, but carrying a numeric `pop` property to bias on. */
const WEIGHTED_SQUARES = JSON.stringify({
  type: 'FeatureCollection',
  features: [
    { ...square(0, 0, 10, 10), properties: { pop: 1 } },
    { ...square(10, 0, 20, 10), properties: { pop: 100 } },
  ],
});

describe('samplePointPool', () => {
  it('samples a plain point pool from the draw area, ignoring per-target constraints', async () => {
    // Line mode + an unsatisfiable separation: the pool sampler must override
    // both (points only, no separation) and still fill the requested size.
    const pool = await samplePointPool(
      settings({
        area: 'custom',
        customGeoJson: SQUARE,
        targetMode: 'line',
        targetCount: 3,
        minSeparationKm: 5000,
      }),
      400,
    );
    expect(pool).toHaveLength(400);
    for (const p of pool) {
      expect(p.lat).toBeGreaterThanOrEqual(0);
      expect(p.lat).toBeLessThanOrEqual(10);
      expect(p.lng).toBeGreaterThanOrEqual(0);
      expect(p.lng).toBeLessThanOrEqual(10);
    }
  });
});

describe('generateTargets', () => {
  it('generates the requested number of valid world points', async () => {
    const targets = await generateTargets(settings({ targetCount: 25 }));
    expect(targets).toHaveLength(25);
    for (const t of targets) {
      expect(t.coord.lat).toBeGreaterThanOrEqual(-90);
      expect(t.coord.lat).toBeLessThanOrEqual(90);
      expect(t.coord.lng).toBeGreaterThanOrEqual(-180);
      expect(t.coord.lng).toBeLessThanOrEqual(180);
      expect(t.lineEnd).toBeUndefined();
    }
  });

  it('clamps every emitted coordinate to 6 decimal places', async () => {
    const targets = await generateTargets(
      settings({
        targetMode: 'line',
        targetCount: 5,
        minLineLengthKm: 500,
        maxLineLengthKm: 5000,
      }),
    );
    const round6 = (v: number) => Math.round(v * 1e6) / 1e6;
    for (const t of targets) {
      for (const c of t.lineEnd ? [t.coord, t.lineEnd] : [t.coord]) {
        expect(c.lat).toBe(round6(c.lat));
        expect(c.lng).toBe(round6(c.lng));
      }
    }
  });

  it('respects minimum separation', async () => {
    const targets = await generateTargets(settings({ targetCount: 5, minSeparationKm: 1000 }));
    for (let i = 0; i < targets.length; i++) {
      for (let j = i + 1; j < targets.length; j++) {
        expect(distance(targets[i].coord, targets[j].coord)).toBeGreaterThanOrEqual(1000);
      }
    }
  });

  it('keeps custom-area points inside the polygon', async () => {
    const targets = await generateTargets(
      settings({
        area: 'custom',
        customGeoJson: SQUARE,
        targetCount: 30,
      }),
    );
    for (const t of targets) {
      expect(t.coord.lat).toBeGreaterThanOrEqual(0);
      expect(t.coord.lat).toBeLessThanOrEqual(10);
      expect(t.coord.lng).toBeGreaterThanOrEqual(0);
      expect(t.coord.lng).toBeLessThanOrEqual(10);
    }
  });

  it('generates two endpoints per target in line mode', async () => {
    const targets = await generateTargets(
      settings({
        area: 'custom',
        customGeoJson: SQUARE,
        targetMode: 'line',
        targetCount: 3,
      }),
    );
    expect(targets).toHaveLength(3);
    for (const t of targets) {
      expect(t.lineEnd).toBeDefined();
      expect(t.lineEnd!.lat).toBeGreaterThanOrEqual(0);
      expect(t.lineEnd!.lat).toBeLessThanOrEqual(10);
    }
  });

  it('separates BOTH endpoints of every line in endpoints mode', async () => {
    const minSep = 800;
    const targets = await generateTargets(
      settings({
        targetMode: 'line',
        lineAnchor: 'endpoints',
        targetCount: 4,
        minSeparationKm: minSep,
      }),
    );
    // Flatten to all endpoints; ends[2k], ends[2k+1] belong to the same line.
    const ends = targets.flatMap((t) => [t.coord, t.lineEnd!]);
    for (let i = 0; i < ends.length; i++) {
      for (let j = i + 1; j < ends.length; j++) {
        // A line's own two ends are governed by line length, not separation — skip.
        if (Math.floor(i / 2) === Math.floor(j / 2)) continue;
        expect(distance(ends[i], ends[j])).toBeGreaterThanOrEqual(minSep);
      }
    }
  });

  it('keeps generated lines from crossing when no-intersect is on', async () => {
    const targets = await generateTargets(
      settings({
        targetMode: 'line',
        lineAnchor: 'endpoints',
        targetCount: 6,
        maxLineLengthKm: 3000,
        lineNoIntersect: true,
      }),
    );
    expect(targets).toHaveLength(6);
    const gc = (a: Coordinate, b: Coordinate) => turf.greatCircle(turf.point([a.lng, a.lat]), turf.point([b.lng, b.lat]), { npoints: 64 });
    const lines = targets.map((t) => ({ a: t.coord, b: t.lineEnd!, f: gc(t.coord, t.lineEnd!) }));
    for (let i = 0; i < lines.length; i++) {
      for (let j = i + 1; j < lines.length; j++) {
        const hits = turf.lineIntersect(lines[i].f, lines[j].f).features;
        const ends = [lines[i].a, lines[i].b, lines[j].a, lines[j].b];
        // A crossing is an intersection that isn't on a shared endpoint.
        const crosses = hits.some((h) => {
          const [lng, lat] = h.geometry.coordinates;
          return !ends.some((e) => distance(e, { lat, lng }) < 1);
        });
        expect(crosses).toBe(false);
      }
    }
  });

  it('rejects empty custom GeoJSON', async () => {
    await expect(generateTargets(settings({ area: 'custom' }))).rejects.toThrow(/No custom GeoJSON/);
  });

  it('rejects countries mode with no selection', async () => {
    await expect(generateTargets(settings({ area: 'countries' }))).rejects.toThrow();
  });

  it('fails clearly when separation cannot be satisfied', async () => {
    await expect(
      generateTargets(
        settings({
          area: 'custom',
          customGeoJson: SQUARE,
          targetCount: 10,
          minSeparationKm: 5000,
        }),
      ),
    ).rejects.toThrow(/constraint|separation/i);
  });

  it('keeps every point within reach of a neighbor (max separation)', async () => {
    const targets = await generateTargets(settings({ targetCount: 6, maxSeparationKm: 1500 }));
    for (let i = 1; i < targets.length; i++) {
      const nearestEarlier = Math.min(...targets.slice(0, i).map((t) => distance(t.coord, targets[i].coord)));
      expect(nearestEarlier).toBeLessThanOrEqual(1500);
    }
  });

  it('never places a point inside a circular no-pick zone', async () => {
    const center: Coordinate = { lat: 0, lng: 0 };
    const targets = await generateTargets(
      settings({
        targetCount: 40,
        exclusions: [{ id: 'z', kind: 'circle', enabled: true, center, radiusKm: 2000 }],
      }),
    );
    for (const t of targets) {
      expect(distance(center, t.coord)).toBeGreaterThan(2000);
    }
  });

  it('never places a point inside a GeoJSON no-pick zone', async () => {
    const inner = JSON.stringify(square(3, 3, 7, 7));
    const targets = await generateTargets(
      settings({
        area: 'custom',
        customGeoJson: SQUARE,
        targetCount: 40,
        exclusions: [{ id: 'z', kind: 'geojson', enabled: true, geoJson: inner }],
      }),
    );
    for (const t of targets) {
      const insideInner = t.coord.lng > 3 && t.coord.lng < 7 && t.coord.lat > 3 && t.coord.lat < 7;
      expect(insideInner).toBe(false);
    }
  });

  it('omits excluded regions from sampling', async () => {
    const targets = await generateTargets(
      settings({
        area: 'custom',
        customGeoJson: TWO_SQUARES,
        excludedRegions: ['shape:1'], // drop the right-hand square (lng 10–20)
        targetCount: 30,
      }),
    );
    for (const t of targets) {
      expect(t.coord.lng).toBeLessThanOrEqual(10);
    }
  });

  it('never samples a region whose weight is 0', async () => {
    const targets = await generateTargets(
      settings({
        area: 'custom',
        customGeoJson: TWO_SQUARES,
        regionWeights: [{ key: 'shape:1', weight: 0 }], // mute the right square
        targetCount: 30,
      }),
    );
    for (const t of targets) expect(t.coord.lng).toBeLessThanOrEqual(10);
  });

  it('per-region sampling balances a big region against a tiny one', async () => {
    const bigAndTiny = JSON.stringify({
      type: 'FeatureCollection',
      features: [square(0, 0, 20, 20), square(20, 0, 21, 1)], // 400 deg² vs 1 deg²
    });
    const countInTiny = async (mode: 'area' | 'region') => {
      const targets = await generateTargets(
        settings({
          area: 'custom',
          customGeoJson: bigAndTiny,
          samplingMode: mode,
          targetCount: 200,
        }),
      );
      return targets.filter((t) => t.coord.lng >= 20).length;
    };
    expect(await countInTiny('area')).toBeLessThan(20);
    expect(await countInTiny('region')).toBeGreaterThan(30);
  });

  // Region-equal ("every region equally likely") + a line length band used to
  // die with "could not find a point": the far end was drawn blind on the
  // length ring, then thinned by its region's density over the GLOBAL max —
  // and the global max belongs to the smallest region, so a candidate in a
  // large one survived with probability ≈ (smallest area / its own area).
  // v3 stratifies the far end like drawPoint instead (pick a region by ONE
  // weighted draw, then reject-sample that region), so mismatched region
  // sizes cost nothing.
  describe('region-equal line bands (stratified far end)', () => {
    // A large region and a far-away tiny one (12800× smaller): the shape that
    // collapsed the old density thinning. The big one spans ~8900 km so
    // big↔big pairs comfortably satisfy the 5000 km minimum.
    const BIG_AND_FAR_TINY = JSON.stringify({
      type: 'FeatureCollection',
      features: [square(-40, -20, 40, 20), square(100, 0, 100.5, 0.5)],
    });
    const bandSettings = (over: Partial<GenerationSettings> = {}): GenerationSettings =>
      settings({
        area: 'custom',
        customGeoJson: BIG_AND_FAR_TINY,
        samplingMode: 'region',
        targetMode: 'line',
        targetCount: 6,
        minSeparationKm: 300,
        minLineLengthKm: 5000,
        maxLineLengthKm: 15000,
        ...over,
      });
    const seeded = (label: string) => createSeededRng(sha256(utf8(label)));

    it('generates in-band lines and lets the tiny region host endpoints', async () => {
      const targets = await generateTargets(bandSettings(), undefined, { rng: seeded('region-lines') });
      expect(targets.length).toBeGreaterThanOrEqual(6);
      const inTiny = (c: Coordinate) => c.lng >= 100 && c.lng <= 100.5 && c.lat >= 0 && c.lat <= 0.5;
      let tinyHits = 0;
      for (const t of targets) {
        expect(t.lineEnd).toBeDefined();
        const len = distance(t.coord, t.lineEnd!);
        // Wrapped lines are emitted as two chained segments; these settings
        // stay under the antipode, so each target is the full line.
        expect(len).toBeGreaterThanOrEqual(5000 - 1);
        expect(len).toBeLessThanOrEqual(15000 + 1);
        if (inTiny(t.coord) || inTiny(t.lineEnd!)) tinyHits++;
      }
      // Region-equal: the 6400×-smaller region must actually participate.
      expect(tinyHits).toBeGreaterThanOrEqual(1);
    }, 30000);

    it('pinned v2 contracts still replay the density-thinned path (and starve)', async () => {
      await expect(
        generateTargets(bandSettings({ targetCount: 1 }), undefined, {
          algo: GEN_ALGO_V2,
          rng: seeded('region-lines-v2'),
        }),
      ).rejects.toThrow(/far end|Could not/i);
    }, 30000);

    it('an archipelago (tiny islands, world-spanning hull bbox) neither starves nor hogs', async () => {
      // A MultiPolygon of two specks 150° apart: its hull bbox is ~half the
      // globe while its land is ~2×0.25 deg². Under hull-bbox weighting its
      // region-equal weight was (hull/land) ≈ 24000× the square's — it soaked
      // up every pick and could never be hit. Parts sampling keeps it equal.
      const archipelago = {
        type: 'Feature',
        properties: {},
        geometry: {
          type: 'MultiPolygon',
          coordinates: [
            [
              [
                [-120, 0],
                [-119.5, 0],
                [-119.5, 0.5],
                [-120, 0.5],
                [-120, 0],
              ],
            ],
            [
              [
                [30, 10],
                [30.5, 10],
                [30.5, 10.5],
                [30, 10.5],
                [30, 10],
              ],
            ],
          ],
        },
      };
      const geo = JSON.stringify({
        type: 'FeatureCollection',
        features: [square(0, 0, 10, 10), archipelago],
      });
      const targets = await generateTargets(settings({ area: 'custom', customGeoJson: geo, samplingMode: 'region', targetCount: 60 }), undefined, {
        rng: seeded('archipelago'),
      });
      expect(targets).toHaveLength(60);
      const inIslands = targets.filter((t) => t.coord.lng < -100 || (t.coord.lng >= 30 && t.coord.lat >= 10)).length;
      // Region-equal across TWO regions → roughly half each, not 0, not all.
      expect(inIslands).toBeGreaterThan(15);
      expect(inIslands).toBeLessThan(45);
    }, 30000);

    it('an exact-length band still works in region mode (ring-construction phase)', async () => {
      // A zero-width band can never be hit by bbox sampling — the ring phase
      // must construct the far end at the exact distance inside a picked region.
      const targets = await generateTargets(bandSettings({ targetCount: 2, minLineLengthKm: 10000, maxLineLengthKm: 10000, minSeparationKm: 0 }), undefined, {
        rng: seeded('region-exact'),
      });
      expect(targets.length).toBeGreaterThanOrEqual(2);
      for (const t of targets) {
        expect(distance(t.coord, t.lineEnd!)).toBeCloseTo(10000, -1);
      }
    }, 30000);
  });

  it('enforces a minimum number of regions touched in line mode', async () => {
    const regions = customRegions(parseCustomGeoJson(TWO_SQUARES));
    const targets = await generateTargets(
      settings({
        area: 'custom',
        customGeoJson: TWO_SQUARES,
        targetMode: 'line',
        targetCount: 4,
        minRegionsTouched: 2,
      }),
    );
    for (const t of targets) {
      expect(t.lineEnd).toBeDefined();
      expect(countRegionsTouched(t.coord, t.lineEnd!, regions)).toBeGreaterThanOrEqual(2);
    }
  });
});

describe('generation type & bias', () => {
  it('generates circle targets with the configured radius', async () => {
    const targets = await generateTargets(settings({ targetMode: 'circle', targetCount: 3, circleRadiusKm: 250 }));
    expect(targets).toHaveLength(3);
    for (const t of targets) {
      expect(t.radius).toBe(250);
      expect(t.lineEnd).toBeUndefined();
    }
  });

  it('respects line length bounds', async () => {
    const targets = await generateTargets(
      settings({
        targetMode: 'line',
        targetCount: 4,
        minLineLengthKm: 1000,
        maxLineLengthKm: 3000,
      }),
    );
    for (const t of targets) {
      const len = distance(t.coord, t.lineEnd!);
      expect(len).toBeGreaterThanOrEqual(1000);
      expect(len).toBeLessThanOrEqual(3000);
    }
  });

  it('samples outside the polygons in custom "outside" mode', async () => {
    const targets = await generateTargets(
      settings({
        area: 'custom',
        customGeoJson: SQUARE,
        sampleOutside: true,
        targetCount: 30,
      }),
    );
    for (const t of targets) {
      const inside = t.coord.lng > 0 && t.coord.lng < 10 && t.coord.lat > 0 && t.coord.lat < 10;
      expect(inside).toBe(false);
    }
  });

  it('property bias favors high-value regions', async () => {
    const targets = await generateTargets(
      settings({
        area: 'custom',
        customGeoJson: WEIGHTED_SQUARES,
        targetCount: 100,
        biasMode: 'property',
        biasProperty: 'pop',
        biasStrength: 3,
      }),
    );
    // pop=100 region is ~8000× as likely as pop=1 → essentially all land right.
    expect(targets.filter((t) => t.coord.lng >= 10).length).toBeGreaterThan(85);
  });

  it('negative bias strength favors low-value regions', async () => {
    const targets = await generateTargets(
      settings({
        area: 'custom',
        customGeoJson: WEIGHTED_SQUARES,
        targetCount: 100,
        biasMode: 'property',
        biasProperty: 'pop',
        biasStrength: -3,
      }),
    );
    expect(targets.filter((t) => t.coord.lng < 10).length).toBeGreaterThan(85);
  });

  it('bias strength 0 turns property bias off', async () => {
    const targets = await generateTargets(
      settings({
        area: 'custom',
        customGeoJson: WEIGHTED_SQUARES,
        targetCount: 100,
        biasMode: 'property',
        biasProperty: 'pop',
        biasStrength: 0,
      }),
    );
    const right = targets.filter((t) => t.coord.lng >= 10).length;
    expect(right).toBeGreaterThan(30);
    expect(right).toBeLessThan(70);
  });
});

describe('computeRegionWeights', () => {
  it('normalizes manual weights with the hottest region at 1', () => {
    const regions = customRegions(parseCustomGeoJson(TWO_SQUARES));
    const w = computeRegionWeights(
      regions,
      settings({
        regionWeights: [
          { key: 'shape:0', weight: 3 },
          { key: 'shape:1', weight: 1 },
        ],
      }),
    );
    const byKey = Object.fromEntries(w.map((x) => [x.key, x]));
    expect(byKey['shape:0'].weight).toBe(3);
    expect(byKey['shape:0'].norm).toBe(1);
    expect(byKey['shape:1'].norm).toBeCloseTo(1 / 3, 5);
  });

  // Three regions carrying values 1 / 10 / 100 (shape:0 / shape:1 / shape:2).
  const VALUE_SQUARES = JSON.stringify({
    type: 'FeatureCollection',
    features: [
      { ...square(0, 0, 10, 10), properties: { v: 1 } },
      { ...square(10, 0, 20, 10), properties: { v: 10 } },
      { ...square(20, 0, 30, 10), properties: { v: 100 } },
    ],
  });
  const weightsByVal = (overrides: Record<string, unknown>) => {
    const regions = customRegions(parseCustomGeoJson(VALUE_SQUARES));
    const w = computeRegionWeights(regions, settings({ biasMode: 'property', biasProperty: 'v', biasFloor: 0, ...overrides }));
    const by = Object.fromEntries(w.map((x) => [x.key, x.weight]));
    return [by['shape:0'], by['shape:1'], by['shape:2']]; // v = 1, 10, 100
  };

  it('linear scale spreads by magnitude', () => {
    const [lo, mid, hi] = weightsByVal({ biasScale: 'linear' });
    expect(lo).toBeCloseTo(0, 5);
    expect(mid).toBeCloseTo(9 / 99, 3); // (10-1)/(100-1)
    expect(hi).toBeCloseTo(1, 5);
  });

  it('log scale lifts the low end', () => {
    const [, mid] = weightsByVal({ biasScale: 'log' });
    expect(mid).toBeCloseTo(0.5, 2); // log1p(9)/log1p(99)
  });

  it('rank scale spaces regions evenly', () => {
    expect(weightsByVal({ biasScale: 'rank' })).toEqual([0, 0.5, 1]);
  });

  it('floor raises the minimum weight (1 = uniform)', () => {
    const w = weightsByVal({ biasFloor: 1 });
    expect(w[0]).toBeCloseTo(1, 5);
    expect(w[1]).toBeCloseTo(1, 5);
    expect(w[2]).toBeCloseTo(1, 5);
  });

  it('invert favors low values', () => {
    const [lo, , hi] = weightsByVal({ biasInvert: true });
    expect(lo).toBeGreaterThan(hi);
  });

  it('drops excluded regions before normalizing', () => {
    const regions = customRegions(parseCustomGeoJson(TWO_SQUARES));
    const w = computeRegionWeights(regions, settings({ excludedRegions: ['shape:1'] }));
    expect(w).toHaveLength(1);
    expect(w[0].key).toBe('shape:0');
    expect(w[0].norm).toBe(1);
  });

  it('treats weight 0 as off (the unified on/off)', () => {
    const regions = customRegions(parseCustomGeoJson(TWO_SQUARES));
    const w = computeRegionWeights(regions, settings({ regionWeights: [{ key: 'shape:1', weight: 0 }] }));
    expect(w).toHaveLength(1);
    expect(w[0].key).toBe('shape:0');
  });
});

describe('draw masks & midpoint lines', () => {
  const box = (minLng: number, minLat: number, maxLng: number, maxLat: number): Coordinate[] => [
    { lat: minLat, lng: minLng },
    { lat: minLat, lng: maxLng },
    { lat: maxLat, lng: maxLng },
    { lat: maxLat, lng: minLng },
  ];

  it('include mask clips generation to inside the drawn polygon', async () => {
    const targets = await generateTargets(
      settings({
        targetCount: 30,
        exclusions: [{ id: 'i', kind: 'polygon', enabled: true, mode: 'include', path: box(0, 0, 10, 10) }],
      }),
    );
    for (const t of targets) {
      expect(t.coord.lng).toBeGreaterThanOrEqual(0);
      expect(t.coord.lng).toBeLessThanOrEqual(10);
      expect(t.coord.lat).toBeGreaterThanOrEqual(0);
      expect(t.coord.lat).toBeLessThanOrEqual(10);
    }
  });

  it('include mask stays efficient even when tiny against the whole world', async () => {
    // A 1°×1° include box over the world would exhaust rejection sampling before
    // the fix; now we sample from the mask's bbox directly.
    const targets = await generateTargets(
      settings({
        targetCount: 20,
        exclusions: [{ id: 'i', kind: 'polygon', enabled: true, mode: 'include', path: box(0, 0, 1, 1) }],
      }),
    );
    expect(targets).toHaveLength(20);
    for (const t of targets) {
      expect(t.coord.lng).toBeGreaterThanOrEqual(0);
      expect(t.coord.lng).toBeLessThanOrEqual(1);
      expect(t.coord.lat).toBeGreaterThanOrEqual(0);
      expect(t.coord.lat).toBeLessThanOrEqual(1);
    }
  });

  it('weights regions by their in-zone area, not their full area', async () => {
    // Two equal in-zone strips, but the lower one belongs to a region whose bbox
    // sprawls far outside the zone (lng 0–40) — the France/Russia case. Before
    // the fix it was weighted by that full bbox (~4× the in-zone slice) and
    // grabbed ~80% of the points; now, weighted by its slice inside the zone,
    // the two strips split ~50/50. (targetCount is capped at 100.)
    const regions = JSON.stringify({
      type: 'FeatureCollection',
      features: [
        square(0, 0, 40, 10), // wide region — bbox mostly OUTSIDE the zone
        square(0, 10, 10, 20), // tall region — fully inside the zone
      ],
    });
    const targets = await generateTargets(
      settings({
        area: 'custom',
        customGeoJson: regions,
        targetCount: 100,
        exclusions: [{ id: 'i', kind: 'polygon', enabled: true, mode: 'include', path: box(0, 0, 10, 20) }],
      }),
    );
    for (const t of targets) {
      expect(t.coord.lng).toBeGreaterThanOrEqual(0);
      expect(t.coord.lng).toBeLessThanOrEqual(10);
    }
    const lower = targets.filter((t) => t.coord.lat < 10).length; // the wide region's strip
    expect(lower).toBeGreaterThan(30); // ~50, not the pre-fix ~80
    expect(lower).toBeLessThan(68);
  });

  it('polygon exclude mask discards points inside it', async () => {
    const targets = await generateTargets(
      settings({
        area: 'custom',
        customGeoJson: SQUARE,
        targetCount: 40,
        exclusions: [{ id: 'e', kind: 'polygon', enabled: true, mode: 'exclude', path: box(3, 3, 7, 7) }],
      }),
    );
    for (const t of targets) {
      const inside = t.coord.lng > 3 && t.coord.lng < 7 && t.coord.lat > 3 && t.coord.lat < 7;
      expect(inside).toBe(false);
    }
  });

  it('midpoint line mode derives ends from a length and separates midpoints', async () => {
    const targets = await generateTargets(
      settings({
        targetMode: 'line',
        lineAnchor: 'midpoint',
        targetCount: 4,
        minLineLengthKm: 1000,
        maxLineLengthKm: 1000,
        minSeparationKm: 2000,
      }),
    );
    const mids: Coordinate[] = [];
    for (const t of targets) {
      expect(t.lineEnd).toBeDefined();
      expect(distance(t.coord, t.lineEnd!)).toBeCloseTo(1000, -2); // ~1000 km line
      mids.push(midpoint(t.coord, t.lineEnd!));
    }
    for (let i = 0; i < mids.length; i++) {
      for (let j = i + 1; j < mids.length; j++) {
        expect(distance(mids[i], mids[j])).toBeGreaterThanOrEqual(1950); // min-sep on midpoints
      }
    }
  });

  it('normalizes endpoint longitudes across the antimeridian (no collapse to points)', async () => {
    // Box hugging the +180 meridian; long lines push an endpoint across it.
    const targets = await generateTargets(
      settings({
        area: 'custom',
        customGeoJson: JSON.stringify(square(175, -5, 180, 5)),
        targetMode: 'line',
        lineAnchor: 'midpoint',
        minLineLengthKm: 1500,
        maxLineLengthKm: 1500,
        targetCount: 15,
      }),
    );
    for (const t of targets) {
      expect(t.lineEnd).toBeDefined();
      // Both ends must stay in canonical range, or the store's parse/validate
      // round-trip drops them and the line renders as a point.
      for (const c of [t.coord, t.lineEnd!]) {
        expect(c.lng).toBeGreaterThanOrEqual(-180);
        expect(c.lng).toBeLessThanOrEqual(180);
      }
      expect(distance(t.coord, t.lineEnd!)).toBeCloseTo(1500, -2);
    }
    // At least one line genuinely straddled the antimeridian (ends on opposite sides).
    expect(targets.some((t) => Math.sign(t.coord.lng) !== Math.sign(t.lineEnd!.lng))).toBe(true);
  });

  it('midpoint line length varies uniformly across the range', async () => {
    const targets = await generateTargets(
      settings({
        targetMode: 'line',
        lineAnchor: 'midpoint',
        targetCount: 25,
        minLineLengthKm: 500,
        maxLineLengthKm: 3000,
      }),
    );
    const lens = targets.map((t) => distance(t.coord, t.lineEnd!));
    for (const l of lens) {
      expect(l).toBeGreaterThanOrEqual(450);
      expect(l).toBeLessThanOrEqual(3050);
    }
    expect(Math.max(...lens) - Math.min(...lens)).toBeGreaterThan(800); // genuinely spread
  });
});

describe('fixed & pairs line anchoring', () => {
  const CANBERRA = { lat: -35.28, lng: 149.13 };
  const near = (a: Coordinate, b: Coordinate) => Math.abs(a.lat - b.lat) < 1e-6 && Math.abs(a.lng - b.lng) < 1e-6;

  it('fixed mode pins one end to the single anchor; the other is sampled', async () => {
    const targets = await generateTargets(
      settings({
        targetMode: 'line',
        lineAnchor: 'fixed',
        lineAnchorPoints: [CANBERRA],
        targetCount: 6,
        minLineLengthKm: 500,
      }),
    );
    expect(targets).toHaveLength(6);
    for (const t of targets) {
      expect(t.lineEnd).toBeDefined();
      expect(near(t.coord, CANBERRA)).toBe(true); // anchor is the fixed end
      expect(near(t.lineEnd!, CANBERRA)).toBe(false); // free end is elsewhere
      expect(distance(t.coord, t.lineEnd!)).toBeGreaterThanOrEqual(490);
    }
  });

  it('fixed mode round-robins over multiple anchors', async () => {
    const A = { lat: 0, lng: 0 };
    const B = { lat: 10, lng: 10 };
    const targets = await generateTargets(
      settings({
        targetMode: 'line',
        lineAnchor: 'fixed',
        lineAnchorPoints: [A, B],
        targetCount: 4,
      }),
    );
    // Indices 0,2 → A; 1,3 → B.
    expect(near(targets[0].coord, A)).toBe(true);
    expect(near(targets[1].coord, B)).toBe(true);
    expect(near(targets[2].coord, A)).toBe(true);
    expect(near(targets[3].coord, B)).toBe(true);
  });

  it('pairs mode emits unique lines between the anchor points', async () => {
    const pts = [
      { lat: 0, lng: 0 },
      { lat: 0, lng: 10 },
      { lat: 10, lng: 0 },
    ];
    const targets = await generateTargets(
      settings({
        targetMode: 'line',
        lineAnchor: 'pairs',
        lineAnchorPoints: pts,
        targetCount: 3, // C(3,2) = 3
      }),
    );
    expect(targets).toHaveLength(3);
    const seen = new Set<string>();
    for (const t of targets) {
      expect(t.lineEnd).toBeDefined();
      // both ends are anchors
      expect(pts.some((p) => near(t.coord, p))).toBe(true);
      expect(pts.some((p) => near(t.lineEnd!, p))).toBe(true);
      // unordered, unique
      const key = [t.coord, t.lineEnd!]
        .map((c) => `${c.lat},${c.lng}`)
        .sort()
        .join('|');
      expect(seen.has(key)).toBe(false);
      seen.add(key);
    }
  });

  it('pairs mode rejects when more lines are requested than unique pairs exist', async () => {
    const pts = [
      { lat: 0, lng: 0 },
      { lat: 0, lng: 10 },
      { lat: 10, lng: 0 },
    ];
    await expect(
      generateTargets(
        settings({
          targetMode: 'line',
          lineAnchor: 'pairs',
          lineAnchorPoints: pts,
          targetCount: 4, // only 3 unique pairs
        }),
      ),
    ).rejects.toThrow(/unique line/);
  });

  it('pairs mode filters pairs by the length constraint', async () => {
    // (0,0)-(0,10) ≈ 1111 km, (0,0)-(10,0) ≈ 1111 km, (0,10)-(10,0) ≈ 1568 km.
    const pts = [
      { lat: 0, lng: 0 },
      { lat: 0, lng: 10 },
      { lat: 10, lng: 0 },
    ];
    const targets = await generateTargets(
      settings({
        targetMode: 'line',
        lineAnchor: 'pairs',
        lineAnchorPoints: pts,
        targetCount: 2,
        maxLineLengthKm: 1200, // drops the diagonal
      }),
    );
    expect(targets).toHaveLength(2);
    for (const t of targets) expect(distance(t.coord, t.lineEnd!)).toBeLessThanOrEqual(1200);
    // The third (long) pair pushes the request past what fits → reject.
    await expect(
      generateTargets(
        settings({
          targetMode: 'line',
          lineAnchor: 'pairs',
          lineAnchorPoints: pts,
          targetCount: 3,
          maxLineLengthKm: 1200,
        }),
      ),
    ).rejects.toThrow(/unique line/);
  });
});

describe('intersect line anchoring', () => {
  const CANBERRA = { lat: -35.28, lng: 149.13 };
  /** p sits ON the great-circle arc a→b, strictly between the ends. */
  const passesThrough = (a: Coordinate, b: Coordinate, p: Coordinate) =>
    Math.abs(distance(a, p) + distance(p, b) - distance(a, b)) < 1 && distance(a, p) > 0.5 && distance(b, p) > 0.5;

  it('1 point: every line passes through the anchor, which is never an endpoint', async () => {
    const targets = await generateTargets(
      settings({
        targetMode: 'line',
        lineAnchor: 'intersect',
        lineIntersectCount: 1,
        lineAnchorPoints: [CANBERRA],
        targetCount: 6,
        minLineLengthKm: 2000,
        maxLineLengthKm: 8000,
      }),
    );
    expect(targets).toHaveLength(6);
    for (const t of targets) {
      expect(t.lineEnd).toBeDefined();
      expect(passesThrough(t.coord, t.lineEnd!, CANBERRA)).toBe(true);
      const len = distance(t.coord, t.lineEnd!);
      expect(len).toBeGreaterThanOrEqual(1990);
      expect(len).toBeLessThanOrEqual(8010);
    }
  });

  it('1 point: round-robins over multiple anchors', async () => {
    const A = { lat: 0, lng: 0 };
    const B = { lat: 40, lng: 60 };
    const targets = await generateTargets(
      settings({
        targetMode: 'line',
        lineAnchor: 'intersect',
        lineIntersectCount: 1,
        lineAnchorPoints: [A, B],
        targetCount: 4,
      }),
    );
    // Indices 0,2 → through A; 1,3 → through B.
    expect(passesThrough(targets[0].coord, targets[0].lineEnd!, A)).toBe(true);
    expect(passesThrough(targets[1].coord, targets[1].lineEnd!, B)).toBe(true);
    expect(passesThrough(targets[2].coord, targets[2].lineEnd!, A)).toBe(true);
    expect(passesThrough(targets[3].coord, targets[3].lineEnd!, B)).toBe(true);
  });

  it('2 points: every line passes through a unique pair of anchors', async () => {
    const pts = [
      { lat: 0, lng: 0 },
      { lat: 0, lng: 10 },
      { lat: 10, lng: 0 },
    ];
    const targets = await generateTargets(
      settings({
        targetMode: 'line',
        lineAnchor: 'intersect',
        lineIntersectCount: 2,
        lineAnchorPoints: pts,
        targetCount: 3, // C(3,2) = 3
      }),
    );
    expect(targets).toHaveLength(3);
    const seen = new Set<string>();
    for (const t of targets) {
      expect(t.lineEnd).toBeDefined();
      // Exactly the pair's two anchors sit inside the line — never as endpoints.
      const through = pts.map((p, i) => (passesThrough(t.coord, t.lineEnd!, p) ? i : -1)).filter((i) => i >= 0);
      expect(through).toHaveLength(2);
      const key = through.join('|');
      expect(seen.has(key)).toBe(false); // unordered, unique pair per line
      seen.add(key);
    }
  });

  it('2 points: rejects when more lines are requested than unique pairs exist', async () => {
    const pts = [
      { lat: 0, lng: 0 },
      { lat: 0, lng: 10 },
      { lat: 10, lng: 0 },
    ];
    await expect(
      generateTargets(
        settings({
          targetMode: 'line',
          lineAnchor: 'intersect',
          lineIntersectCount: 2,
          lineAnchorPoints: pts,
          targetCount: 4, // only 3 unique pairs
        }),
      ),
    ).rejects.toThrow(/anchor points/);
  });

  it('2 points: total length stays within the range around the anchored core', async () => {
    // Core (0,0)-(0,10) ≈ 1111 km; extensions must keep the total ≤ 1500.
    const A = { lat: 0, lng: 0 };
    const B = { lat: 0, lng: 10 };
    const targets = await generateTargets(
      settings({
        targetMode: 'line',
        lineAnchor: 'intersect',
        lineIntersectCount: 2,
        lineAnchorPoints: [A, B],
        targetCount: 1,
        maxLineLengthKm: 1500,
      }),
    );
    const t = targets[0];
    expect(passesThrough(t.coord, t.lineEnd!, A)).toBe(true);
    expect(passesThrough(t.coord, t.lineEnd!, B)).toBe(true);
    const len = distance(t.coord, t.lineEnd!);
    expect(len).toBeGreaterThan(distance(A, B)); // strictly extends past both anchors
    expect(len).toBeLessThanOrEqual(1510);
  });
});

describe('length over land & dataset scope', () => {
  const SQ = (a: number, b: number, c: number, d: number) => JSON.stringify(square(a, b, c, d));

  it('lengthOverRegions measures the part of a line over land', () => {
    const regions = customRegions(parseCustomGeoJson(SQ(0, 0, 10, 10)));
    const a: Coordinate = { lat: 5, lng: -5 };
    const b: Coordinate = { lat: 5, lng: 15 }; // 20° span; lng 0–10 is over the square
    const land = lengthOverRegions(a, b, regions);
    const full = distance(a, b);
    expect(land).toBeGreaterThan(full * 0.4);
    expect(land).toBeLessThan(full * 0.6);
  });

  it('lengthOverRegions sums across ALL crossed regions, not just one', () => {
    // Three disjoint squares under one path — roughly 333, 555 and 1111 km of
    // the line run inside them. The measurement must be the COMBINED ~2000 km
    // (30+50+100 = 180 in the bug report's terms), not any single region's cut.
    const three = JSON.stringify({
      type: 'FeatureCollection',
      features: [square(0, 0, 3, 5), square(10, 0, 15, 5), square(20, 0, 30, 5)],
    });
    const regions = customRegions(parseCustomGeoJson(three));
    const a: Coordinate = { lat: 2, lng: -2 };
    const b: Coordinate = { lat: 2, lng: 32 };
    const combined = lengthOverRegions(a, b, regions);
    const parts = regions.map((r) => lengthOverRegions(a, b, [r]));
    // Combined = the sum of the per-region measurements (disjoint regions, same
    // densification), and far more than the biggest single region contributes.
    expect(combined).toBeCloseTo(
      parts.reduce((s, p) => s + p, 0),
      3,
    );
    expect(combined).toBeGreaterThan(Math.max(...parts) * 1.5);
    // Ballpark of the analytic ~2000 km (densification leaves boundary slack).
    expect(combined).toBeGreaterThan(1850);
    expect(combined).toBeLessThan(2150);
  });

  it('minLineLandKm passes on length combined across regions (none holds it alone)', async () => {
    // Two squares whose diagonal (~630 km) is under the 700 km requirement: no
    // single region can satisfy it, so a per-region reading of minLineLandKm
    // would reject every attempt and exhaust the draw. Only a line gathering
    // length across BOTH squares can pass.
    const two = JSON.stringify({
      type: 'FeatureCollection',
      features: [square(0, 0, 4, 4), square(10, 0, 14, 4)],
    });
    const regions = customRegions(parseCustomGeoJson(two));
    const targets = await generateTargets(
      settings({
        area: 'custom',
        customGeoJson: two,
        targetMode: 'line',
        lineAnchor: 'midpoint',
        minLineLengthKm: 1000,
        maxLineLengthKm: 3000,
        minLineLandKm: 700,
        targetCount: 2,
      }),
    );
    expect(targets).toHaveLength(2);
    for (const t of targets) {
      const parts = regions.map((r) => lengthOverRegions(t.coord, t.lineEnd!, [r]));
      expect(parts.reduce((s, p) => s + p, 0)).toBeGreaterThanOrEqual(699);
      expect(Math.max(...parts)).toBeLessThan(700); // no single region carried it
    }
  });

  it('discards lines that do not cross enough land', async () => {
    const regions = customRegions(parseCustomGeoJson(SQ(0, 0, 30, 20)));
    const targets = await generateTargets(
      settings({
        area: 'custom',
        customGeoJson: SQ(0, 0, 30, 20),
        targetMode: 'line',
        lineAnchor: 'midpoint',
        minLineLengthKm: 500,
        maxLineLengthKm: 2500,
        minLineLandKm: 300,
        targetCount: 5,
      }),
    );
    for (const t of targets) {
      expect(lengthOverRegions(t.coord, t.lineEnd!, regions)).toBeGreaterThanOrEqual(290);
    }
  });

  it('"all" scope samples outside the regions too (not just inside)', async () => {
    const targets = await generateTargets(
      settings({
        area: 'custom',
        customGeoJson: SQ(0, 0, 10, 10),
        datasetScope: 'all',
        targetCount: 40,
      }),
    );
    const outside = targets.filter((t) => t.coord.lng < 0 || t.coord.lng > 10 || t.coord.lat < 0 || t.coord.lat > 10).length;
    expect(outside).toBeGreaterThan(20); // uniform world → most land outside the tiny square
  });

  it('"all" scope biases toward high-weight regions', async () => {
    const ws = JSON.stringify({
      type: 'FeatureCollection',
      features: [
        { ...square(0, 0, 10, 10), properties: { pop: 1 } },
        { ...square(10, 0, 20, 10), properties: { pop: 100 } },
      ],
    });
    const targets = await generateTargets(
      settings({
        area: 'custom',
        customGeoJson: ws,
        datasetScope: 'all',
        biasMode: 'property',
        biasProperty: 'pop',
        biasStrength: 3,
        biasFloor: 0,
        targetCount: 40,
      }),
    );
    // floor 0 → low region + ocean get weight 0, so points concentrate in the high region.
    const inHigh = targets.filter((t) => t.coord.lng >= 10 && t.coord.lng <= 20 && t.coord.lat >= 0 && t.coord.lat <= 10).length;
    const inLow = targets.filter((t) => t.coord.lng >= 0 && t.coord.lng < 10 && t.coord.lat >= 0 && t.coord.lat <= 10).length;
    expect(inHigh).toBeGreaterThan(inLow);
    expect(inHigh).toBeGreaterThan(30);
  });
});

// A tiny seeded PRNG (mulberry32) — the tests only need a repeatable stream,
// not the real Expand.v1 rng, to prove generateTargets is seed-reproducible.
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const coordsOf = (ts: { coord: Coordinate; lineEnd?: Coordinate }[]) =>
  ts.map((t) => [t.coord.lat, t.coord.lng, t.lineEnd?.lat ?? null, t.lineEnd?.lng ?? null]);

describe('deterministic generation (Fair Draw)', () => {
  it('produces identical targets for the same seed', async () => {
    const s = settings({ targetCount: 20, minSeparationKm: 200 });
    const a = await generateTargets(s, undefined, { rng: mulberry32(12345) });
    const b = await generateTargets(s, undefined, { rng: mulberry32(12345) });
    expect(coordsOf(b)).toEqual(coordsOf(a));
  });

  it('produces different targets for different seeds', async () => {
    const s = settings({ targetCount: 20 });
    const a = await generateTargets(s, undefined, { rng: mulberry32(1) });
    const b = await generateTargets(s, undefined, { rng: mulberry32(2) });
    expect(coordsOf(b)).not.toEqual(coordsOf(a));
  });

  it('is reproducible across all target modes and line anchors', async () => {
    const cases: Partial<GenerationSettings>[] = [
      { targetMode: 'circle', targetCount: 8, circleRadiusKm: 300 },
      { targetMode: 'line', targetCount: 6, lineAnchor: 'endpoints', minLineLengthKm: 100 },
      { targetMode: 'line', targetCount: 6, lineAnchor: 'midpoint', minLineLengthKm: 500, maxLineLengthKm: 1500 },
      { area: 'custom', customGeoJson: TWO_SQUARES, targetMode: 'point', targetCount: 12, samplingMode: 'region' },
    ];
    for (const overrides of cases) {
      const s = settings(overrides);
      const a = await generateTargets(s, undefined, { rng: mulberry32(777) });
      const b = await generateTargets(s, undefined, { rng: mulberry32(777) });
      expect(coordsOf(b)).toEqual(coordsOf(a));
    }
  });

  it('still runs off Math.random when no rng is supplied (back-compat)', async () => {
    const targets = await generateTargets(settings({ targetCount: 5 }));
    expect(targets).toHaveLength(5);
  });
});

describe('countRegionsTouched', () => {
  it('counts the distinct regions a line crosses', () => {
    const regions = customRegions(parseCustomGeoJson(TWO_SQUARES));
    // A line that stays inside the left square touches one region…
    expect(countRegionsTouched({ lat: 5, lng: 2 }, { lat: 5, lng: 8 }, regions)).toBe(1);
    // …one that runs across both touches two.
    expect(countRegionsTouched({ lat: 5, lng: 2 }, { lat: 5, lng: 18 }, regions)).toBe(2);
  });
});

describe('discourage (soft) zones', () => {
  /** A soft circle over the left half of the SQUARE area. */
  const soft = (weight: number, falloff?: 'linear' | 'squared' | 'rooted' | 'log') =>
    settings({
      area: 'custom',
      customGeoJson: SQUARE,
      targetCount: 1,
      exclusions: [
        {
          id: 'z',
          kind: 'circle',
          enabled: true,
          mode: 'discourage',
          center: { lat: 5, lng: 5 },
          radiusKm: 400,
          weight,
          ...(falloff ? { falloff } : {}),
        },
      ],
    });

  /** Share of a pool that landed inside the zone. */
  const insideShare = async (s: GenerationSettings, n = 3000) => {
    const pool = await samplePointPool(s, n);
    return pool.filter((p) => distance({ lat: 5, lng: 5 }, p) <= 400).length / n;
  };

  it('thins a zone by exactly the weight it declares, without emptying it', async () => {
    const w = 0.1;
    const base = await insideShare(settings({ area: 'custom', customGeoJson: SQUARE, targetCount: 1 }));
    const thinned = await insideShare(soft(w));
    expect(base).toBeGreaterThan(0.05); // the zone is a real chunk of the area
    expect(thinned).toBeGreaterThan(0); // still reachable — that's the point of soft

    // Analytic check, not a hand-picked threshold. A linear falloff weights a
    // point at r/R by w + (1−w)·(r/R); averaged over the disc (area element
    // 2r dr / R²) that's w + (1−w)·⅔. Rejection thinning then renormalizes
    // against the untouched rest of the area.
    const meanWeight = w + (1 - w) * (2 / 3);
    const expected = (base * meanWeight) / (base * meanWeight + (1 - base));
    expect(thinned).toBeCloseTo(expected, 1);
    expect(thinned).toBeLessThan(base);
  });

  it('a centre weight of 0 still lets the edge of the zone through', async () => {
    // Weight 0 only bites at the exact centre; the falloff lifts it back to
    // normal at the radius, so the zone thins toward its middle, not away.
    const share = await insideShare(soft(0));
    expect(share).toBeGreaterThan(0);
  });

  it('a weight of 1 is a no-op — and costs no rng draw', async () => {
    // Same seed, with and without an inert soft zone: identical output proves
    // the zone neither rejected anything nor shifted the rng sequence.
    const withZone = await generateTargets(soft(1), undefined, { rng: mulberry32(4242) });
    const without = await generateTargets(settings({ area: 'custom', customGeoJson: SQUARE, targetCount: 1 }), undefined, { rng: mulberry32(4242) });
    expect(coordsOf(withZone)).toEqual(coordsOf(without));
  });

  it('squared falloff bites harder than rooted at the same centre weight', async () => {
    // squared keeps the penalty near-full most of the way out; rooted releases
    // it almost immediately — so squared must leave fewer points in the zone.
    const sq = await insideShare(soft(0.2, 'squared'));
    const rt = await insideShare(soft(0.2, 'rooted'));
    expect(sq).toBeLessThan(rt);
  });

  it('is reproducible under a seeded rng', async () => {
    const s = soft(0.3);
    const a = await generateTargets({ ...s, targetCount: 10 }, undefined, { rng: mulberry32(99) });
    const b = await generateTargets({ ...s, targetCount: 10 }, undefined, { rng: mulberry32(99) });
    expect(coordsOf(b)).toEqual(coordsOf(a));
  });

  it('a blocking zone still empties its circle entirely', async () => {
    const pool = await samplePointPool(
      settings({
        area: 'custom',
        customGeoJson: SQUARE,
        targetCount: 1,
        exclusions: [{ id: 'z', kind: 'circle', enabled: true, center: { lat: 5, lng: 5 }, radiusKm: 400 }],
      }),
      1500,
    );
    expect(pool.every((p) => distance({ lat: 5, lng: 5 }, p) > 400)).toBe(true);
  });
});
