import { describe, it, expect } from 'vitest';
import { toYaml, fromYaml, contextToYaml, contextFromYaml } from './context-yaml';
import type { HostConfig, HostRound } from './types';

describe('toYaml / fromYaml round-trip', () => {
  const cases: unknown[] = [
    { a: 1, b: 'hello', c: true, d: null },
    { nested: { x: 1, y: { z: 'deep' } } },
    { list: [1, 2, 3], strings: ['a', 'b'], empty: [] },
    {
      items: [
        { k: 1, v: 'one' },
        { k: 2, v: 'two' },
      ],
    },
    { tricky: 'has: colons, "quotes" and\nnewlines\there' },
    { mixed: [{ id: 'x', sub: [{ deep: true }] }] },
    { emptyObj: {}, emptyArr: [] },
    // The generation constraints — nested objects inside sequence items.
    {
      samplingMode: 'region',
      sampleOutside: true,
      circleRadiusKm: 250,
      minLineLengthKm: 500,
      maxLineLengthKm: 4000,
      biasMode: 'property',
      biasProperty: 'pop_est',
      biasStrength: -2,
      excludedRegions: ['shape:1'],
      regionWeights: [{ key: 'US', weight: 2 }],
      exclusions: [
        { id: 'z1', kind: 'circle', enabled: true, center: { lat: 1.5, lng: -2.5 }, radiusKm: 300 },
        { id: 'z2', kind: 'geojson', enabled: false, name: 'x', geoJson: '{"type":"Polygon"}' },
      ],
      minRegionsTouched: 2,
      maxRegionsTouched: 0,
      minLineLandKm: 300,
      lineKeepWithinRegions: true,
      lineNoIntersect: true,
    },
    // Fixed/pairs line anchoring — anchor points with optional labels.
    {
      lineAnchor: 'pairs',
      lineAnchorPoints: [
        { lat: -35.28, lng: 149.13, label: '🇦🇺 Canberra' },
        { lat: 51.5, lng: -0.13 },
      ],
    },
  ];

  it('round-trips structures exactly', () => {
    for (const c of cases) {
      expect(fromYaml(toYaml(c))).toEqual(c);
    }
  });

  it('keeps strings that look like numbers as strings (quoted)', () => {
    expect(fromYaml(toYaml({ n: '08' }))).toEqual({ n: '08' });
    expect(fromYaml(toYaml({ n: 7 }))).toEqual({ n: 7 });
  });
});

describe('contextToYaml / contextFromYaml', () => {
  const ctx: HostConfig = {
    id: 'ignore-me',
    name: 'Euro TPG',
    generation: {
      area: 'land',
      countryCodes: ['FR', 'DE'],
      customGeoJson: '',
      customGeoJsonName: '',
      targetMode: 'line',
      targetCount: 2,
      minSeparationKm: 0,
      lineKeepWithinRegions: true,
      lineNoIntersect: true,
    },
    message: { template: '🌍 **New round!**\n\n{targets}\n\nPost below 👇', targetLine: '📍 {coords}', coordPrecision: 5 },
    scoring: {
      scorer: 'closest',
      dedupe: 'last',
      ties: { mode: 'standard', tolerance: 0, unit: 'km' },
      formula: {
        terms: [
          { id: 'dist', kind: 'distance', enabled: true, maxPoints: 5000, zeroKm: 20000 },
          {
            id: 'bonus',
            kind: 'when',
            enabled: true,
            otherwise: 0,
            branches: [
              { id: 'b0', conditions: [{ left: 'distance', op: '<=', right: 100, unit: 'm' }], value: 5000 },
              { id: 'b1', conditions: [{ left: 'rank', op: '==', right: 1 }], value: 'distance * 2' },
            ],
          },
        ],
      },
    },
    exportFormat: { header: 'Rank\\tName', row: '{rank}\\t{name}' },
    targets: [{ input: '48.85, 2.29', lineEndInput: '' }],
    targetMode: 'point',
    circleRadius: 500,
    threadMessages: [
      {
        id: 'm',
        username: 'x',
        timestamp: '',
        body: '',
        imageUrls: [],
        hasImageIndicator: false,
        fingerprint: 'f',
        entries: [],
        excluded: false,
        reviewed: false,
      },
    ],
  };

  it('exports settings + live submissions and round-trips them', () => {
    const yaml = contextToYaml(ctx);
    expect(yaml).toContain('context: "Euro TPG"');
    // The legacy roster field never travels; live submissions DO (they're
    // what makes a mid-round backup exact).
    expect(yaml).toContain('threadMessages:');
    expect(yaml).not.toContain('roster:');

    // The line generation constraints are part of the exported settings.
    expect(yaml).toContain('lineKeepWithinRegions: true');
    expect(yaml).toContain('lineNoIntersect: true');

    const back = contextFromYaml(yaml)!;
    expect(back.name).toBe('Euro TPG');
    expect(back.generation).toEqual(ctx.generation);
    expect(back.message).toEqual(ctx.message);
    expect(back.scoring).toEqual(ctx.scoring);
    expect(back.exportFormat).toEqual(ctx.exportFormat);
    expect(back.targets).toEqual(ctx.targets);
    expect(back.threadMessages).toEqual(ctx.threadMessages);
    // Absent-in-file fields materialize their defaults, not undefined.
    expect(back.submissionNameKind).toBe('nickname');
    expect(back.lockRoster).toBe(false);
    // Ping consent: exports materialize the default, but the all-default shape
    // (everyone opted in) canonicalizes back to an absent field on import —
    // exactly like a pre-pings file.
    expect(yaml).toContain('pings:');
    expect(back.pings).toBeUndefined();
    const withoutPings = yaml.replace(/^pings:\n(?: .*\n)*/m, '');
    expect(withoutPings).not.toContain('pings');
    expect(contextFromYaml(withoutPings)!.pings).toBeUndefined();
    expect(back).not.toHaveProperty('roster');
  });

  it('round-trips firstRoundNumber, defaulting round-1 back to absent', () => {
    const continued: HostConfig = { ...ctx, firstRoundNumber: 326 };
    const yaml = contextToYaml(continued);
    expect(yaml).toContain('firstRoundNumber: 326');
    expect(contextFromYaml(yaml)!.firstRoundNumber).toBe(326);
    // The default (start at 1) never travels — old exports stay byte-identical.
    const plain = contextToYaml(ctx);
    expect(plain).not.toContain('firstRoundNumber');
    expect(contextFromYaml(plain)!).not.toHaveProperty('firstRoundNumber');
  });

  it('round-trips the game colour, defaulting unset back to absent', () => {
    const withColor: HostConfig = { ...ctx, accentColor: '#22c55e' };
    const yaml = contextToYaml(withColor);
    expect(yaml).toContain('accentColor: "#22c55e"');
    expect(contextFromYaml(yaml)!.accentColor).toBe('#22c55e');
    // Unset never travels — old exports stay byte-identical.
    const plain = contextToYaml(ctx);
    expect(plain).not.toContain('accentColor');
    expect(contextFromYaml(plain)!).not.toHaveProperty('accentColor');
  });

  it('round-trips hidden board pages, defaulting all-shown back to absent', () => {
    const withHidden: HostConfig = { ...ctx, hiddenBoardTabs: ['map', 'seeds'] };
    const yaml = contextToYaml(withHidden);
    expect(yaml).toContain('hiddenBoardTabs:');
    expect(contextFromYaml(yaml)!.hiddenBoardTabs).toEqual(['map', 'seeds']);
    // The default (everything shown) never travels — old exports stay byte-identical.
    const plain = contextToYaml(ctx);
    expect(plain).not.toContain('hiddenBoardTabs');
    expect(contextFromYaml(plain)!).not.toHaveProperty('hiddenBoardTabs');
  });

  it('round-trips the 5K distance, defaulting 100 m back to absent', () => {
    const tight: HostConfig = { ...ctx, fiveKMeters: 20 };
    const yaml = contextToYaml(tight);
    expect(yaml).toContain('fiveKMeters: 20');
    expect(contextFromYaml(yaml)!.fiveKMeters).toBe(20);
    // The default never travels — old exports stay byte-identical.
    const plain = contextToYaml(ctx);
    expect(plain).not.toContain('fiveKMeters');
    expect(contextFromYaml(plain)!).not.toHaveProperty('fiveKMeters');
    // A hand-edited 100 or junk canonicalizes to absent on the way in.
    const handEdited = (v: string) => contextFromYaml(plain.replace('published:', `fiveKMeters: ${v}\npublished:`))!;
    expect(handEdited('100')).not.toHaveProperty('fiveKMeters');
    expect(handEdited('lots')).not.toHaveProperty('fiveKMeters');
    expect(handEdited('30').fiveKMeters).toBe(30);
  });

  it('round-trips the distance unit, defaulting km back to absent', () => {
    const yaml = contextToYaml({ ...ctx, distanceUnit: 'miles' });
    expect(yaml).toContain('distanceUnit: "miles"');
    expect(contextFromYaml(yaml)!.distanceUnit).toBe('miles');
    const plain = contextToYaml(ctx);
    expect(plain).not.toContain('distanceUnit');
    const handEdited = (v: string) => contextFromYaml(plain.replace('published:', `distanceUnit: "${v}"\npublished:`))!;
    expect(handEdited('km')).not.toHaveProperty('distanceUnit');
    expect(handEdited('parsecs')).not.toHaveProperty('distanceUnit');
    expect(handEdited('smoots').distanceUnit).toBe('smoots');
  });

  it('round-trips ping consent (default + per-player choices)', () => {
    const withPings: HostConfig = {
      ...ctx,
      pings: { defaultOptIn: false, overrides: { 'id-a': true, 'id-b': false } },
    };
    const back = contextFromYaml(contextToYaml(withPings))!;
    expect(back.pings).toEqual(withPings.pings);
    // An opted-out default round-trips even with no per-player choices.
    const outByDefault: HostConfig = { ...ctx, pings: { defaultOptIn: false, overrides: {} } };
    expect(contextFromYaml(contextToYaml(outByDefault))!.pings).toEqual(outByDefault.pings);
  });

  it('round-trips the generator library', () => {
    const withGens: HostConfig = {
      ...ctx,
      generators: [
        { id: 'g1', name: 'Europe', settings: ctx.generation },
        { id: 'g2', name: 'World', settings: { ...ctx.generation, area: 'world' } },
      ],
      selectedGeneratorId: 'g2',
    };
    const back = contextFromYaml(contextToYaml(withGens))!;
    expect(back.generators).toEqual(withGens.generators);
    expect(back.selectedGeneratorId).toBe('g2');
  });

  it('leaves the library absent for pre-library exports', () => {
    const back = contextFromYaml(contextToYaml(ctx))!;
    expect(back.generators).toBeUndefined();
    expect(back.selectedGeneratorId).toBeUndefined();
  });

  it('round-trips the carry-over rule, byte-identically', () => {
    const withCarry: HostConfig = {
      ...ctx,
      generation: {
        ...ctx.generation,
        carryOver: { lookback: 3, radius: 'discourage', radiusKm: 750, region: 'block', minWeight: 0.15, falloff: 'squared' },
      },
    };
    const yaml = contextToYaml(withCarry);
    const back = contextFromYaml(yaml)!;
    expect(back.generation.carryOver).toEqual(withCarry.generation.carryOver);
    expect(contextToYaml({ ...back, id: withCarry.id })).toBe(yaml);
  });

  it('stays absent — and byte-identical to before — for generators that never used it', () => {
    expect(contextFromYaml(contextToYaml(ctx))!.generation.carryOver).toBeUndefined();
  });

  it('rejects junk', () => {
    expect(contextFromYaml('not: a context')).toBeNull();
    expect(contextFromYaml('')).toBeNull();
  });
});

// ─── Exact round-trip: the backup-format invariant ───────────
//
// The cloud backup hashes the exported YAML as its dirty check and restores
// from it verbatim, so export → import → export MUST be byte-identical and
// import must lose nothing. This fixture populates every HostConfig field.

import { contextPlayersFromYaml } from './context-yaml';
import type { HostPlayer, ParsedThreadMessage } from './types';

const REGISTRY: HostPlayer[] = [
  { id: 'p1', username: 'alice', nickname: 'Alice', aliases: ['alice_old'] },
  { id: 'p2', nickname: 'Bob' },
  { id: 'p3', username: 'cara' },
  { id: 'p-unreferenced', nickname: 'Nobody' },
];

const msg = (id: string, playerId: string, lat: number): ParsedThreadMessage => ({
  id,
  username: 'alice',
  timestamp: '2026-07-01T12:00:00Z',
  body: `${lat}, 2.5`,
  imageUrls: ['https://example.invalid/attachments/1/2/img.jpg?ex=abc&is=def&hm=ghi'],
  hasImageIndicator: true,
  fingerprint: `fp-${id}`,
  entries: [
    {
      playerId,
      player: 'Alice',
      coord: { lat, lng: 2.5 },
      sourceLine: `${lat}, 2.5`,
      viaMention: false,
      corrected: true,
      match: 'exact',
      autoMatchedFrom: 'Alicee',
    },
  ],
  excluded: false,
  reviewed: true,
  source: 'thread',
});

function maximalContext(): HostConfig {
  const bigGeoJson = JSON.stringify({
    type: 'FeatureCollection',
    features: Array.from({ length: 60 }, (_, i) => ({
      type: 'Feature',
      properties: { name: `zone-${i}` },
      geometry: {
        type: 'Polygon',
        coordinates: [
          [
            [i, 0],
            [i + 1, 0],
            [i + 1, 1],
            [i, 0],
          ],
        ],
      },
    })),
  });
  const generation = {
    area: 'custom',
    countryCodes: ['FR', 'DE'],
    customGeoJson: bigGeoJson,
    customGeoJsonName: 'my zones',
    targetMode: 'line',
    targetCount: 2,
    minSeparationKm: 100,
    lineKeepWithinRegions: true,
    lineNoIntersect: true,
    exclusions: [
      { id: 'z1', kind: 'circle', enabled: true, center: { lat: 1.5, lng: -2.5 }, radiusKm: 300 },
      { id: 'z2', kind: 'geojson', enabled: false, name: 'no-go', geoJson: bigGeoJson },
    ],
  } as unknown as HostConfig['generation'];
  const scoring: HostConfig['scoring'] = {
    scorer: 'closest',
    dedupe: 'last',
    ties: { mode: 'standard', tolerance: 0, unit: 'km' },
    teamMode: 'individual',
    lowerWins: false,
    formula: {
      terms: [{ id: 'dist', kind: 'distance', enabled: true, maxPoints: 5000, zeroKm: 20000 }],
    } as HostConfig['scoring']['formula'],
  };
  const snapshot = {
    generation,
    generatorId: 'g1',
    targets: [{ input: '48.85, 2.29', lineEndInput: '50.0, 3.0' }],
    targetMode: 'line' as const,
    circleRadius: 750,
    scoring,
    threadMessages: [msg('m-r1', 'p1', 48.9)],
    teams: [
      { id: 't1', name: 'Team A', memberIds: ['p1'] },
      { id: 't2', name: 'Team B', memberIds: ['p2'] },
    ],
    fairDraw: {
      enabled: true,
      drawTimeUtc: '2026-07-01T18:00:00Z',
      seed: 'round 1 draw',
      committed: {
        code: 'code-a',
        specHash: 'deadbeef',
        url: 'https://example.invalid/verify?c=code-a',
        roundNumber: 100,
        roundCount: 2,
        drawTimeUtc: '2026-07-01T18:00:00Z',
        algo: 'v1',
      },
      result: {
        round: 100,
        roundCount: 2,
        beaconRandomness: 'cafe',
        derivedSeed: 'f00d',
        matchingRelays: ['relay-a', 'relay-b'],
        generatedAt: 1780423200000,
      },
    },
  };
  return {
    id: 'ctx-original',
    name: 'Maximal season',
    generation,
    generators: [
      { id: 'g1', name: 'Zones', settings: generation },
      { id: 'g2', name: 'World', settings: { ...generation, area: 'world' } },
    ],
    selectedGeneratorId: 'g1',
    message: {
      template: '🌍 **Round {n}!**\n\n{targets}',
      targetLine: '📍 {coords}',
      coordPrecision: 5,
      announcements: [
        {
          id: 'a1',
          name: 'Round start',
          template: 'Go! {targets} {missing}',
          targetLine: '{coords}',
          lineTemplates: { point: '{coords}', line: '{coords} → {end}' },
        },
      ],
      roundEnd: '2026-07-03T18:00',
    } as unknown as HostConfig['message'],
    scoring,
    exportFormat: { header: 'Rank\tName', row: '{rank}\t{name}' },
    targets: [{ input: '41.9, 12.5', lineEndInput: '' }],
    targetMode: 'point',
    circleRadius: 500,
    threadMessages: [
      // "Score as" rulings ride on entries: a hand-set spot with a note, and a
      // link (manual tie) onto another submission by fingerprint + entry.
      {
        ...msg('m-live-1', 'p1', 41.95),
        entries: msg('m-live-1', 'p1', 41.95).entries.map((e) => ({
          ...e,
          scoreAs: { kind: 'spot' as const, coord: { lat: 41.9, lng: 12.49 }, note: 'summit: rule 4' },
        })),
      },
      {
        ...msg('m-live-2', 'p3', 42.05),
        entries: msg('m-live-2', 'p3', 42.05).entries.map((e) => ({ ...e, scoreAs: { kind: 'link' as const, fingerprint: 'fp-m-live-1', entry: 0 } })),
      },
    ],
    submissionNameKind: 'username',
    lockRoster: true,
    pings: { defaultOptIn: false, overrides: { p1: true, p2: false } },
    teams: snapshot.teams,
    format: { mode: 'gauntlet', eliminateMode: 'count', eliminateCount: 1, basis: 'round' },
    roundDefaults: { durationHours: 48, startTimeOfDay: '18:00' },
    rounds: [
      {
        id: 'r1',
        index: 1,
        name: 'Opening',
        status: 'locked',
        startTime: '2026-07-01T18:00',
        endTime: '2026-07-03T18:00',
        snapshot,
        outcome: {
          rows: [
            {
              name: 'Alice',
              players: ['Alice'],
              playerIds: ['p1'],
              coord: { lat: 48.9, lng: 2.5 },
              sourceCoords: [{ lat: 48.9, lng: 2.5 }],
              distanceKm: 12.3,
              rank: 1,
              points: 4990,
              breakdown: [{ ruleId: 'dist', label: 'Distance', points: 4990 }],
              imageUrls: ['https://example.invalid/attachments/1/2/img.jpg?ex=abc'],
              location: 'Paris, France',
            },
          ],
          eliminated: ['p2'],
          summary: '🏆 Alice leads. ❌ Bob eliminated.',
        },
        lockedAt: 1780596000000,
        scoredBy: { name: '@tpg-kit/scoring', version: '0.0.1' },
        manualEliminations: [{ key: 'p2', reason: 'no submission' }],
        botRoundId: 'b1',
        botResultsPosted: true,
        botStartPost: 'host',
      },
      {
        id: 'r2',
        index: 2,
        status: 'active',
        startTime: '2026-07-03T18:00',
        snapshot: { ...snapshot, threadMessages: [], fairDraw: undefined as never },
      } as unknown as HostRoundLike,
    ] as HostConfig['rounds'],
    currentRoundId: 'r2',
    fairDraw: {
      enabled: true,
      drawTimeUtc: '2026-07-05T18:00:00Z',
      seed: 'round 2 draw',
    },
    fiveKMeters: 20,
    distanceUnit: 'miles',
    firstRoundNumber: 326,
    accentColor: '#a855f7',
    hiddenBoardTabs: ['rules'],
    season: 4,
    discordServer: 'CG',
    discordThreadUrl: 'https://discord.com/channels/1/2/3',
    rules: { mode: 'markdown', markdown: '# Rules\n\n1. Be nice.' },
    botLink: { guildId: 'guild-1', gameId: 'g1', seasonId: 's1', threadId: 'thread-1', guildName: 'A server', gameTitle: 'A game', seasonNumber: 3 },
    published: {
      slug: 'maximal-season',
      lastUpdated: 1780596100000,
      status: 'live',
      includeImages: true,
      salt: 'c2FsdA',
      live: { keyId: 'key1', expiresAt: '2027-02-01T00:00:00.000Z', seasonId: 's1' },
    },
  };
}
type HostRoundLike = NonNullable<HostConfig['rounds']>[number];

/**
 * Every HostConfig field. Adding a field to HostConfig fails to compile here
 * until it's listed — and the test below then fails until maximalContext()
 * carries a value for it, so a new field can't silently miss the backup format.
 */
const EVERY_FIELD: Record<keyof HostConfig, true> = {
  id: true,
  name: true,
  generation: true,
  generators: true,
  selectedGeneratorId: true,
  message: true,
  scoring: true,
  exportFormat: true,
  targets: true,
  targetMode: true,
  circleRadius: true,
  threadMessages: true,
  teams: true,
  submissionNameKind: true,
  lockRoster: true,
  pings: true,
  season: true,
  discordServer: true,
  discordThreadUrl: true,
  rules: true,
  accentColor: true,
  hiddenBoardTabs: true,
  fiveKMeters: true,
  distanceUnit: true,
  format: true,
  roundDefaults: true,
  firstRoundNumber: true,
  rounds: true,
  currentRoundId: true,
  published: true,
  fairDraw: true,
  botLink: true,
};

/**
 * Every HostRound field, the same way: a field added to a round (D50's `scoredBy`, say) fails to compile
 * here until it's listed, and the test below then fails until one of maximalContext()'s rounds carries it.
 */
const EVERY_ROUND_FIELD: Record<keyof HostRound, true> = {
  id: true,
  index: true,
  name: true,
  status: true,
  startTime: true,
  endTime: true,
  snapshot: true,
  outcome: true,
  lockedAt: true,
  scoredBy: true,
  manualEliminations: true,
  botRoundId: true,
  botResultsPosted: true,
  botStartPost: true,
};

describe('backup-format round-trip (maximal context)', () => {
  it('the maximal fixture sets every HostConfig field', () => {
    const ctx = maximalContext();
    const missing = (Object.keys(EVERY_FIELD) as (keyof HostConfig)[]).filter((k) => ctx[k] === undefined);
    expect(missing).toEqual([]);
  });

  it('and every HostRound field, on one of its rounds', () => {
    const rounds = maximalContext().rounds!;
    const missing = (Object.keys(EVERY_ROUND_FIELD) as (keyof HostRound)[]).filter((k) => rounds.every((r) => r[k] === undefined));
    expect(missing).toEqual([]);
  });

  it('object round-trip is exact modulo the blanked id', () => {
    const ctx = maximalContext();
    // The active round's snapshot must not carry an `undefined` fairDraw key —
    // the emitter would write `fairDraw: null` and it'd come back as null.
    delete (ctx.rounds![1].snapshot as { fairDraw?: unknown }).fairDraw;

    const yaml = contextToYaml(ctx, REGISTRY);
    const back = contextFromYaml(yaml)!;
    // The one field that stays behind, on purpose (see "the board's salt").
    const { salt: _salt, ...pointer } = ctx.published!;
    expect(back).toEqual({ ...ctx, id: '', published: pointer });
  });

  it('embeds exactly the referenced registry rows (incl. live submitters)', () => {
    const ctx = maximalContext();
    const players = contextPlayersFromYaml(contextToYaml(ctx, REGISTRY));
    const ids = players.map((p) => p.id).sort();
    // p3 only appears in LIVE threadMessages — must still be embedded.
    expect(ids).toEqual(['p1', 'p2', 'p3']);
    expect(players.find((p) => p.id === 'p1')).toEqual(REGISTRY[0]);
  });

  it('export → import → export is byte-identical', () => {
    const ctx = maximalContext();
    delete (ctx.rounds![1].snapshot as { fairDraw?: unknown }).fairDraw;

    const y1 = contextToYaml(ctx, REGISTRY);
    const ctx2 = { ...contextFromYaml(y1)!, id: ctx.id };
    const y2 = contextToYaml(ctx2, contextPlayersFromYaml(y1));
    expect(y2).toBe(y1);
  });

  it('round-trips a minimal context to identical YAML too (defaults materialize)', () => {
    const minimal: HostConfig = {
      id: 'min',
      name: 'Bare',
      generation: { area: 'world' } as unknown as HostConfig['generation'],
      message: { template: '', targetLine: '', coordPrecision: 5 },
      scoring: {
        scorer: 'closest',
        dedupe: 'last',
        formula: { terms: [] } as unknown as HostConfig['scoring']['formula'],
      },
    };
    const y1 = contextToYaml(minimal);
    const ctx2 = { ...contextFromYaml(y1)!, id: 'min' };
    const y2 = contextToYaml(ctx2, contextPlayersFromYaml(y1));
    expect(y2).toBe(y1);
  });
});

describe("the board's salt", () => {
  it('never goes in the file, and the rest of the pointer does', () => {
    const ctx = maximalContext();
    const yaml = contextToYaml(ctx);
    expect(yaml).not.toContain(ctx.published!.salt!);
    expect(yaml).not.toMatch(/^\s*salt:/m);
    const { salt: _salt, ...pointer } = ctx.published!;
    expect(contextFromYaml(yaml)?.published).toEqual(pointer);
  });

  it('is dropped from an older file that still has one', () => {
    const older = contextToYaml(maximalContext()).replace(/^published:\n/m, 'published:\n  salt: "c2FsdA"\n');
    expect(older).toMatch(/^\s*salt:/m);
    expect(contextFromYaml(older)?.published?.salt).toBeUndefined();
    expect(contextFromYaml(older)?.published?.slug).toBe('maximal-season');
  });
});

describe('the bot link', () => {
  it('stays out of the file when unset, so existing backup hashes hold', () => {
    const { botLink: _unset, ...ctx } = maximalContext();
    expect(contextToYaml(ctx as HostConfig)).not.toContain('botLink');
  });

  it('comes back as it went', () => {
    const ctx = maximalContext();
    expect(contextFromYaml(contextToYaml(ctx))?.botLink).toEqual(ctx.botLink);
  });

  it("brings each round's bot round back with it, as a backup restores the whole thing", () => {
    const back = contextFromYaml(contextToYaml(maximalContext()))!;
    expect(back.rounds!.map((round) => [round.botRoundId, round.botResultsPosted, round.botStartPost])).toEqual([
      ['b1', true, 'host'],
      [undefined, undefined, undefined],
    ]);
  });
});

describe("a round's engine (D50)", () => {
  /** maximalContext() as it was before rounds recorded their engine: no round has one. */
  const unstamped = (): HostConfig => {
    const ctx = maximalContext();
    delete (ctx.rounds![1].snapshot as { fairDraw?: unknown }).fairDraw;
    for (const round of ctx.rounds!) delete round.scoredBy;
    return ctx;
  };
  const stamped = (): HostConfig => {
    const ctx = maximalContext();
    delete (ctx.rounds![1].snapshot as { fairDraw?: unknown }).fairDraw;
    return ctx;
  };
  const again = (yaml: string) => contextToYaml({ ...contextFromYaml(yaml)!, id: 'ctx-max' }, contextPlayersFromYaml(yaml));

  it('stays out of the file for a round without one, so a context locked before it has the file (and backup hash) it had', () => {
    const yaml = contextToYaml(unstamped(), REGISTRY);
    expect(yaml).not.toContain('scoredBy');
    expect(again(yaml)).toBe(yaml);
    expect(contextFromYaml(yaml)!.rounds!.every((r) => !('scoredBy' in r))).toBe(true);
    // The stamped file is that file with the stamp's three lines under its round, and nothing else.
    const withStamp = contextToYaml(stamped(), REGISTRY);
    expect(withStamp.replace('\n    scoredBy:\n      name: "@tpg-kit/scoring"\n      version: "0.0.1"', '')).toBe(yaml);
  });

  it('comes back as it went, to the byte, for a round that has one', () => {
    const ctx = stamped();
    const yaml = contextToYaml(ctx, REGISTRY);
    expect(yaml).toContain('    lockedAt: 1780596000000\n    scoredBy:\n      name: "@tpg-kit/scoring"\n      version: "0.0.1"\n');
    const back = contextFromYaml(yaml)!;
    expect(back.rounds!.map((r) => r.scoredBy)).toEqual([{ name: '@tpg-kit/scoring', version: '0.0.1' }, undefined]);
    expect(again(yaml)).toBe(yaml);
  });
});

describe('Discord ids', () => {
  it("stay out of an exported file, as that's what makes a real ping", () => {
    const ctx = { ...maximalContext(), teams: [{ id: 't', memberIds: ['p9'] }] } as unknown as HostConfig;
    const yaml = contextToYaml(ctx, [{ id: 'p9', username: 'someone', nickname: 'Someone', discordUserId: '100000000000000001' }]);
    expect(yaml).toContain('someone');
    expect(yaml).not.toContain('100000000000000001');
  });

  describe('in the text of a post', () => {
    const row = (source: 'bot' | 'thread' | undefined, id: string) => ({
      id,
      fingerprint: `f-${id}`,
      username: 'Mira',
      timestamp: '',
      body: 'Team post with <@100000000000000001> and <@!100000000000000002>\n1.5, 2.5',
      imageUrls: [],
      hasImageIndicator: false,
      excluded: false,
      reviewed: false,
      ...(source ? { source } : {}),
      entries: [{ playerId: 'p9', player: 'Mira', coord: { lat: 1.5, lng: 2.5 }, sourceLine: '<@100000000000000001> 1.5, 2.5', viaMention: true }],
    });
    const ctx = (rows: unknown[]) =>
      ({
        ...maximalContext(),
        threadMessages: rows,
        rounds: [{ id: 'r1', index: 1, status: 'locked', snapshot: { ...maximalContext().rounds![0].snapshot, threadMessages: rows } }],
      }) as unknown as HostConfig;

    it("masks a bot row's mentions, in the live list and in every round", () => {
      const yaml = contextToYaml(ctx([row('bot', 'a')]));
      expect(yaml).not.toMatch(/<@!?\d+>/);
      expect(yaml).not.toContain('100000000000000001');
      expect(yaml).not.toContain('100000000000000002');
      expect(yaml).toContain('@someone');
    });

    it('leaves a pasted row as it is', () => {
      for (const source of ['thread', undefined] as const) {
        const yaml = contextToYaml(ctx([row(source, 'a')]));
        expect(yaml).toContain('<@100000000000000001>');
      }
    });

    it('stays byte-identical from export to import to export', () => {
      const first = contextToYaml(ctx([row('bot', 'a'), row('thread', 'b')]));
      const parsed = contextFromYaml(first)!;
      expect(contextToYaml({ ...parsed, id: 'x' })).toBe(first);
    });

    it("doesn't touch the row it was given", () => {
      const given = ctx([row('bot', 'a')]);
      contextToYaml(given);
      expect(given.threadMessages?.[0].body).toContain('<@100000000000000001>');
    });
  });
});
