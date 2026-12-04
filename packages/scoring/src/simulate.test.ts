import { describe, it, expect } from 'vitest';
import { simulateRounds, MAX_SIMULATED_ROUNDS } from './simulate';
import { customRegions, parseCustomGeoJson } from '@tpg-kit/targets';
import { distance } from '@tpg-kit/geo';
import type { CarriedTarget } from './carry-over';
import type { GeneratedTarget, GenerationSettings } from './types';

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

/** ~2,200 km on a side at the equator — room for a handful of spaced rounds. */
const AREA = JSON.stringify(square(0, 0, 20, 20));
const FOUR_BOXES = JSON.stringify({
  type: 'FeatureCollection',
  features: [square(0, 0, 5, 5), square(10, 0, 15, 5), square(0, 10, 5, 15), square(10, 10, 15, 15)],
});

const settings = (over: Partial<GenerationSettings> = {}): GenerationSettings => ({
  area: 'custom',
  customGeoJson: AREA,
  customGeoJsonName: 'box',
  countryCodes: [],
  targetMode: 'point',
  targetCount: 1,
  minSeparationKm: 0,
  ...over,
});

const points = (t: GeneratedTarget[]) => t.flatMap((x) => (x.lineEnd ? [x.coord, x.lineEnd] : [x.coord]));

describe('simulateRounds', () => {
  it('draws the requested number of consecutive rounds', async () => {
    const sim = await simulateRounds(settings(), 10);
    expect(sim.rounds).toHaveLength(10);
    expect(sim.rounds.map((r) => r.index)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    expect(sim.stats.rounds).toBe(10);
    expect(sim.stats.targets).toBe(10);
  });

  it('clamps the count to something a preview can carry', async () => {
    const sim = await simulateRounds(settings(), MAX_SIMULATED_ROUNDS + 50);
    expect(sim.rounds.length).toBe(MAX_SIMULATED_ROUNDS);
  });

  it('honours a blocking carry-over radius ACROSS rounds', async () => {
    const radiusKm = 400;
    const sim = await simulateRounds(settings({ carryOver: { lookback: 3, radius: 'block', radiusKm } }), 8);
    expect(sim.rounds.length).toBeGreaterThan(3);
    // Every round must clear the previous three — the window, not all history.
    for (let i = 1; i < sim.rounds.length; i++) {
      const mine = points(sim.rounds[i].targets);
      for (const prev of sim.rounds.slice(Math.max(0, i - 3), i)) {
        for (const p of points(prev.targets)) {
          for (const q of mine) expect(distance(p, q)).toBeGreaterThanOrEqual(radiusKm - 1e-6);
        }
      }
    }
  });

  it('lets a round return to ground that has fallen out of the window', async () => {
    // A 1-round look-back over a small area: with 40 rounds, something has to
    // come back near an older target, or the window isn't sliding at all.
    const sim = await simulateRounds(settings({ carryOver: { lookback: 1, radius: 'block', radiusKm: 600 } }), 40);
    const all = sim.rounds.map((r) => points(r.targets));
    let revisited = false;
    for (let i = 0; i < all.length && !revisited; i++) {
      for (let j = i + 2; j < all.length && !revisited; j++) {
        for (const p of all[i]) for (const q of all[j]) if (distance(p, q) < 600) revisited = true;
      }
    }
    expect(revisited).toBe(true);
  });

  it('reports running dry instead of throwing, once it has drawn something', async () => {
    // A blocking radius far too big for the area: the first round always fits,
    // the second cannot.
    const sim = await simulateRounds(settings({ carryOver: { lookback: 5, radius: 'block', radiusKm: 20_000 } }), 10);
    expect(sim.rounds).toHaveLength(1);
    expect(sim.stats.ranDry?.afterRounds).toBe(1);
    expect(sim.stats.ranDry?.message).toBeTruthy();
  });

  it('still throws when the setup itself is broken', async () => {
    await expect(simulateRounds(settings({ customGeoJson: 'not json' }), 5)).rejects.toThrow();
  });

  it('carries the seed rounds into the first draw', async () => {
    // Seed a target dead centre with a radius that covers most of the area —
    // round 1 must already be pushed away from it.
    const seed: CarriedTarget[][] = [[{ coord: { lat: 10, lng: 10 }, roundIndex: 99 }]];
    const sim = await simulateRounds(settings({ carryOver: { lookback: 2, radius: 'block', radiusKm: 900 } }), 3, { seed });
    for (const p of points(sim.rounds[0].targets)) {
      expect(distance(p, { lat: 10, lng: 10 })).toBeGreaterThanOrEqual(900 - 1e-6);
    }
  });

  it('an empty seed round still occupies its slot in the window', async () => {
    // Look-back 1 with an EMPTY most-recent round means nothing is carried, so
    // round 1 is unconstrained even though a seed was supplied.
    const sim = await simulateRounds(settings({ carryOver: { lookback: 1, radius: 'block', radiusKm: 20_000 } }), 1, { seed: [[]] });
    expect(sim.rounds).toHaveLength(1);
  });

  // ── What playback draws ──
  // Each round carries the masks that were in force WHEN IT WAS DRAWN, so the
  // transport bar can show the board the sampler actually saw. If these drift
  // from the constraints, playback quietly starts lying.

  it('records the zones that were in force for each round', async () => {
    const radiusKm = 500;
    const sim = await simulateRounds(settings({ carryOver: { lookback: 2, radius: 'block', radiusKm } }), 5);
    expect(sim.lookback).toBe(2);
    expect(sim.rounds[0].zones).toHaveLength(0); // nothing before it
    expect(sim.rounds[1].zones).toHaveLength(1); // round 1
    expect(sim.rounds[2].zones).toHaveLength(2); // rounds 1–2
    expect(sim.rounds[3].zones).toHaveLength(2); // window is full
    expect(sim.rounds[4].zones).toHaveLength(2);
    for (const z of sim.rounds[4].zones) {
      expect(z.radiusKm).toBe(radiusKm);
      expect(z.weight).toBe(0); // a block
    }
  });

  it('a recorded zone sits exactly on the round it came from', async () => {
    const sim = await simulateRounds(settings({ carryOver: { lookback: 1, radius: 'block', radiusKm: 400 } }), 3);
    const from = points(sim.rounds[1].targets);
    const centres = sim.rounds[2].zones.map((z) => z.center);
    expect(centres).toEqual(from);
  });

  it('records a soft zone with its weight and curve, so it renders as it samples', async () => {
    const sim = await simulateRounds(settings({ carryOver: { lookback: 1, radius: 'discourage', radiusKm: 700, minWeight: 0.15, falloff: 'squared' } }), 3);
    expect(sim.rounds[2].zones[0]).toMatchObject({ radiusKm: 700, weight: 0.15, falloff: 'squared' });
  });

  it('records no zones at all when no rule is on', async () => {
    const sim = await simulateRounds(settings(), 4);
    expect(sim.lookback).toBe(0);
    expect(sim.rounds.every((r) => r.zones.length === 0)).toBe(true);
  });

  it('a region-blocking rule stops consecutive rounds sharing a region', async () => {
    const regions = customRegions(parseCustomGeoJson(FOUR_BOXES));
    const sim = await simulateRounds(settings({ customGeoJson: FOUR_BOXES, samplingMode: 'region', carryOver: { lookback: 1, region: 'block' } }), 12, {
      regions,
    });
    const keyOf = (t: GeneratedTarget[]) => {
      const p = t[0].coord;
      return regions.find((r) => p.lng >= r.bbox[0] && p.lng <= r.bbox[2] && p.lat >= r.bbox[1] && p.lat <= r.bbox[3])?.key;
    };
    for (let i = 1; i < sim.rounds.length; i++) {
      expect(keyOf(sim.rounds[i].targets)).not.toBe(keyOf(sim.rounds[i - 1].targets));
    }
  });

  it('reports progress once per round', async () => {
    const seen: number[] = [];
    await simulateRounds(settings(), 5, { onProgress: (done) => seen.push(done) });
    expect(seen).toEqual([1, 2, 3, 4, 5]);
  });

  it('is reproducible under a seeded rng', async () => {
    const rng = (seed: number) => {
      let a = seed >>> 0;
      return () => {
        a |= 0;
        a = (a + 0x6d2b79f5) | 0;
        let t = Math.imul(a ^ (a >>> 15), 1 | a);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
      };
    };
    const opts = { carryOver: { lookback: 2, radius: 'discourage' as const, radiusKm: 500, minWeight: 0.1 } };
    const a = await simulateRounds(settings(opts), 6, { rng: rng(1234) });
    const b = await simulateRounds(settings(opts), 6, { rng: rng(1234) });
    expect(b.rounds.map((r) => points(r.targets))).toEqual(a.rounds.map((r) => points(r.targets)));
  });
});
