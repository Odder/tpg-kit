import { describe, it, expect } from 'vitest';
import { encodePoolSeeds, decodePoolSeeds, poolGenerationOf, bakePoolSeeds, POOL_SEED_COUNT } from './pool-seeds';
import type { HostRound } from '@tpg-kit/scoring';
import type { GenerationSettings } from '@tpg-kit/targets';

const GEN: GenerationSettings = {
  area: 'custom',
  customGeoJson: JSON.stringify({
    type: 'Feature',
    properties: {},
    geometry: {
      type: 'Polygon',
      coordinates: [
        [
          [0, 0],
          [10, 0],
          [10, 10],
          [0, 10],
          [0, 0],
        ],
      ],
    },
  }),
  customGeoJsonName: 'square',
  countryCodes: [],
  targetMode: 'point',
  targetCount: 1,
  minSeparationKm: 0,
};

function round(index: number, generation?: GenerationSettings, status: HostRound['status'] = 'locked'): HostRound {
  return {
    id: `r${index}`,
    index,
    status,
    snapshot: {
      generation: generation ?? GEN,
      targets: [],
      targetMode: generation?.targetMode ?? 'point',
      circleRadius: 500,
      scoring: { scorer: 'closest', dedupe: 'last', ties: { mode: 'standard', tolerance: 0, unit: 'km' } },
      threadMessages: [],
      teams: [],
    },
    outcome: { rows: [], eliminated: [], summary: '' },
  } as unknown as HostRound;
}

describe('encodePoolSeeds / decodePoolSeeds', () => {
  it('round-trips coordinates through the flat array at ~11 m precision', () => {
    const pts = [
      { lat: 12.345678, lng: -98.765432 },
      { lat: -0.00004, lng: 179.99996 },
    ];
    const flat = encodePoolSeeds(pts);
    expect(flat).toHaveLength(4);
    expect(flat[0]).toBe(12.3457);
    expect(flat[1]).toBe(-98.7654);
    const back = decodePoolSeeds(flat);
    for (let i = 0; i < pts.length; i++) {
      expect(Math.abs(back[i].lat - pts[i].lat)).toBeLessThan(1e-4);
      expect(Math.abs(back[i].lng - pts[i].lng)).toBeLessThan(1e-4);
    }
  });
});

describe('poolGenerationOf', () => {
  it('picks round 1 of the locked rounds, point draws only', () => {
    expect(poolGenerationOf([round(1)])).toEqual(GEN);
    // Line draws never define a pool (constrained line pools are far too slow).
    expect(poolGenerationOf([round(1, { ...GEN, targetMode: 'line' })])).toBeNull();
    // A later round's generator doesn't leak in when round 1 was a line draw.
    expect(poolGenerationOf([round(1, { ...GEN, targetMode: 'line' }), round(2)])).toBeNull();
    // Unlocked rounds don't count — no locked history, no pool.
    expect(poolGenerationOf([round(1, undefined, 'active')])).toBeNull();
    expect(poolGenerationOf([])).toBeNull();
  });
});

describe('bakePoolSeeds', () => {
  it('samples the draw area into an encoded flat pool', async () => {
    const flat = await bakePoolSeeds([round(1)], 60);
    expect(flat).toHaveLength(120);
    const pts = decodePoolSeeds(flat!);
    for (const p of pts) {
      expect(p.lat).toBeGreaterThanOrEqual(0);
      expect(p.lat).toBeLessThanOrEqual(10);
      expect(p.lng).toBeGreaterThanOrEqual(0);
      expect(p.lng).toBeLessThanOrEqual(10);
    }
  });

  it('returns undefined when the competition defines no point pool', async () => {
    expect(await bakePoolSeeds([round(1, { ...GEN, targetMode: 'line' })], 10)).toBeUndefined();
    expect(await bakePoolSeeds([], 10)).toBeUndefined();
  });

  it('defaults to the standard pool size', () => {
    expect(POOL_SEED_COUNT).toBe(8_000);
  });
});

describe('carry-over and the board pool', () => {
  // A board's pool describes the competition's draw AREA, which doesn't move.
  // Carry-over only conditions where any one round lands, so it must not reach
  // the pool — otherwise every player's coverage rating would shift on each
  // publish for reasons no viewer could see. Snapshots store the recipe (never
  // materialized zones), so this holds by construction; pin it.
  const withCarry: GenerationSettings = {
    ...GEN,
    carryOver: { lookback: 3, radius: 'block', radiusKm: 5000, region: 'block' },
  };

  it('carries the recipe through untouched — it is settings like any other', () => {
    expect(poolGenerationOf([round(1, withCarry)])?.carryOver).toEqual(withCarry.carryOver);
  });

  it('bakes the same pool with the rule on as without — no zones materialize', async () => {
    const plain = await bakePoolSeeds([round(1)], 400);
    const carried = await bakePoolSeeds([round(1, withCarry)], 400);
    expect(carried).toHaveLength(plain!.length);
    // A 5,000 km blocking radius would gut a 10°-square area if it were live.
    const inside = (flat: number[]) => decodePoolSeeds(flat).filter((p) => p.lat >= 0 && p.lat <= 10 && p.lng >= 0 && p.lng <= 10).length;
    expect(inside(carried!)).toBe(carried!.length / 2);
  });
});
