import { describe, it, expect } from 'vitest';
import { carriedTargets, carryOverActive, carriedRegionKeys, resolveCarryOver } from './carry-over';
import type { GenRegion } from '@tpg-kit/targets';
import type { CarryOverSettings, GenerationSettings, HostRound, RoundSnapshot } from './types';

const gen = (over: Partial<GenerationSettings> = {}): GenerationSettings => ({
  area: 'world',
  countryCodes: [],
  customGeoJson: '',
  customGeoJsonName: '',
  targetMode: 'point',
  targetCount: 3,
  minSeparationKm: 0,
  ...over,
});

const round = (id: string, index: number, coords: [number, number][], lineEnds: [number, number][] = []): HostRound => ({
  id,
  index,
  status: 'locked',
  snapshot: {
    generation: gen(),
    targets: coords.map((c, i) => ({
      input: `${c[0]}, ${c[1]}`,
      lineEndInput: lineEnds[i] ? `${lineEnds[i][0]}, ${lineEnds[i][1]}` : '',
    })),
    targetMode: 'point',
    circleRadius: 500,
    scoring: {} as RoundSnapshot['scoring'],
    threadMessages: [],
    teams: [],
  },
});

/** A square region around a coordinate, as a pickable GenRegion. */
const box = (key: string, lat: number, lng: number, half = 5): GenRegion => ({
  key,
  name: key,
  feature: {
    type: 'Feature',
    properties: {},
    geometry: {
      type: 'Polygon',
      coordinates: [
        [
          [lng - half, lat - half],
          [lng + half, lat - half],
          [lng + half, lat + half],
          [lng - half, lat + half],
          [lng - half, lat - half],
        ],
      ],
    },
  },
  bbox: [lng - half, lat - half, lng + half, lat + half],
});

const RULE: CarryOverSettings = { lookback: 2, radius: 'block', radiusKm: 500 };

describe('carryOverActive', () => {
  it('is off without a look-back, whatever the strengths say', () => {
    expect(carryOverActive({ lookback: 0, radius: 'block', radiusKm: 500 })).toBe(false);
  });

  it('is off when the look-back is set but nothing pushes away', () => {
    expect(carryOverActive({ lookback: 3 })).toBe(false);
  });

  it('needs a radius before the distance rule counts', () => {
    expect(carryOverActive({ lookback: 3, radius: 'block', radiusKm: 0 })).toBe(false);
    expect(carryOverActive({ lookback: 3, radius: 'block', radiusKm: 100 })).toBe(true);
  });

  it('a region rule alone is enough', () => {
    expect(carryOverActive({ lookback: 1, region: 'discourage' })).toBe(true);
  });
});

describe('carriedTargets', () => {
  const rounds = [round('r1', 1, [[10, 10]]), round('r2', 2, [[20, 20]]), round('r3', 3, [[30, 30]]), round('r4', 4, [[40, 40]])];

  it('takes the N rounds immediately before the one being drawn', () => {
    const got = carriedTargets(rounds, 'r4', 2);
    expect(got.map((t) => t.roundIndex)).toEqual([2, 3]);
  });

  it('never reaches past the start of the timeline', () => {
    expect(carriedTargets(rounds, 'r2', 5).map((t) => t.roundIndex)).toEqual([1]);
  });

  it('the first round carries nothing', () => {
    expect(carriedTargets(rounds, 'r1', 3)).toEqual([]);
  });

  it('no round id means the end of the timeline — what a new round would see', () => {
    expect(carriedTargets(rounds, null, 2).map((t) => t.roundIndex)).toEqual([3, 4]);
  });

  it('counts every round, whichever generator drew it', () => {
    const mixed = [
      { ...rounds[0], snapshot: { ...rounds[0].snapshot, generatorId: 'a' } },
      { ...rounds[1], snapshot: { ...rounds[1].snapshot, generatorId: 'b' } },
      rounds[2],
    ];
    expect(carriedTargets(mixed, 'r3', 2)).toHaveLength(2);
  });

  it('takes both endpoints of a line target', () => {
    const lines = [round('l1', 1, [[0, 0]], [[5, 5]]), round('l2', 2, [[9, 9]])];
    const got = carriedTargets(lines, 'l2', 1);
    expect(got.map((t) => t.coord)).toEqual([
      { lat: 0, lng: 0 },
      { lat: 5, lng: 5 },
    ]);
  });

  it('a skipped round still uses up a slot in the window', () => {
    const withBlank = [round('r1', 1, [[10, 10]]), round('blank', 2, []), round('r3', 3, [[30, 30]])];
    expect(carriedTargets(withBlank, 'r3', 1)).toEqual([]);
  });

  it('ignores unparseable target inputs', () => {
    const junk: HostRound = { ...round('j', 1, []) };
    junk.snapshot.targets = [{ input: 'not a coordinate', lineEndInput: '' }];
    expect(carriedTargets([junk, round('r2', 2, [])], 'r2', 1)).toEqual([]);
  });
});

describe('resolveCarryOver', () => {
  const carried = [
    { coord: { lat: 10, lng: 10 }, roundIndex: 1 },
    { coord: { lat: 20, lng: 20 }, roundIndex: 2 },
  ];

  it('returns the very same object when the rule is off', () => {
    const s = gen();
    expect(resolveCarryOver(s, carried)).toBe(s);
  });

  it('returns the very same object when there is no history yet', () => {
    const s = gen({ carryOver: RULE });
    expect(resolveCarryOver(s, [])).toBe(s);
  });

  it('turns a blocking radius into exclude circles', () => {
    const out = resolveCarryOver(gen({ carryOver: RULE }), carried);
    expect(out.exclusions).toHaveLength(2);
    expect(out.exclusions![0]).toMatchObject({
      kind: 'circle',
      mode: 'exclude',
      source: 'carryOver',
      radiusKm: 500,
      center: { lat: 10, lng: 10 },
    });
  });

  it("keeps the host's own zones alongside the carried ones", () => {
    const own = { id: 'mine', kind: 'circle' as const, enabled: true, center: { lat: 0, lng: 0 }, radiusKm: 50 };
    const out = resolveCarryOver(gen({ carryOver: RULE, exclusions: [own] }), carried);
    expect(out.exclusions).toHaveLength(3);
    expect(out.exclusions![0]).toBe(own);
    expect(out.exclusions!.filter((z) => z.source === 'carryOver')).toHaveLength(2);
  });

  it('turns a discouraging radius into soft zones carrying the weight + curve', () => {
    const out = resolveCarryOver(gen({ carryOver: { ...RULE, radius: 'discourage', minWeight: 0.1, falloff: 'squared' } }), carried);
    expect(out.exclusions![0]).toMatchObject({ mode: 'discourage', weight: 0.1, falloff: 'squared' });
  });

  it('gives the same history the same zone ids, so a committed hash cannot drift', () => {
    const a = resolveCarryOver(gen({ carryOver: RULE }), carried);
    const b = resolveCarryOver(gen({ carryOver: RULE }), carried);
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
  });

  it('never mutates the settings it was handed', () => {
    const s = gen({ carryOver: RULE });
    resolveCarryOver(s, carried);
    expect(s.exclusions).toBeUndefined();
  });

  describe('regions', () => {
    const regions = [box('A', 10, 10), box('B', 20, 20), box('C', 60, 60)];

    it('switches off every region a recent round landed in', () => {
      const out = resolveCarryOver(gen({ carryOver: { lookback: 2, region: 'block' } }), carried, regions);
      const byKey = new Map(out.regionWeights!.map((w) => [w.key, w.weight]));
      expect(byKey.get('A')).toBe(0);
      expect(byKey.get('B')).toBe(0);
      expect(byKey.has('C')).toBe(false); // untouched regions stay unlisted
    });

    it('multiplies a discouraged region down instead', () => {
      const out = resolveCarryOver(gen({ carryOver: { lookback: 2, region: 'discourage', minWeight: 0.25 } }), carried, regions);
      expect(new Map(out.regionWeights!.map((w) => [w.key, w.weight])).get('A')).toBe(0.25);
    });

    it('compounds when two recent rounds landed in the same region', () => {
      const twice = [
        { coord: { lat: 10, lng: 10 }, roundIndex: 1 },
        { coord: { lat: 11, lng: 11 }, roundIndex: 2 },
      ];
      const out = resolveCarryOver(gen({ carryOver: { lookback: 2, region: 'discourage', minWeight: 0.5 } }), twice, regions);
      expect(new Map(out.regionWeights!.map((w) => [w.key, w.weight])).get('A')).toBe(0.25);
    });

    it("folds into the host's own manual weight rather than replacing it", () => {
      const out = resolveCarryOver(
        gen({ carryOver: { lookback: 2, region: 'discourage', minWeight: 0.5 }, regionWeights: [{ key: 'A', weight: 4 }] }),
        carried,
        regions,
      );
      expect(new Map(out.regionWeights!.map((w) => [w.key, w.weight])).get('A')).toBe(2);
    });

    it('does nothing without a region list (world draws, or not loaded yet)', () => {
      const s = gen({ carryOver: { lookback: 2, region: 'block' } });
      expect(resolveCarryOver(s, carried, [])).toBe(s);
    });

    it('ignores targets that landed outside every region', () => {
      const ocean = [{ coord: { lat: -40, lng: -140 }, roundIndex: 1 }];
      const s = gen({ carryOver: { lookback: 1, region: 'block' } });
      expect(resolveCarryOver(s, ocean, regions)).toBe(s);
    });

    it('applies both carve-outs at once', () => {
      const out = resolveCarryOver(gen({ carryOver: { lookback: 2, radius: 'block', radiusKm: 300, region: 'discourage', minWeight: 0.5 } }), carried, regions);
      expect(out.exclusions).toHaveLength(2);
      expect(out.regionWeights).toHaveLength(2);
    });
  });
});

describe('carriedRegionKeys', () => {
  const regions = [box('A', 10, 10), box('B', 20, 20)];

  it('names the regions a region rule would hit', () => {
    const keys = carriedRegionKeys(
      gen({ carryOver: { lookback: 2, region: 'block' } }),
      [
        { coord: { lat: 10, lng: 10 }, roundIndex: 1 },
        { coord: { lat: 10.5, lng: 10.5 }, roundIndex: 2 },
      ],
      regions,
    );
    expect(keys).toEqual(['A']); // deduped
  });

  it('is empty when the region rule is off', () => {
    const keys = carriedRegionKeys(
      gen({ carryOver: { lookback: 2, radius: 'block', radiusKm: 500 } }),
      [{ coord: { lat: 10, lng: 10 }, roundIndex: 1 }],
      regions,
    );
    expect(keys).toEqual([]);
  });
});
