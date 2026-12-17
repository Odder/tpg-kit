import { describe, it, expect } from 'vitest';
import { buildSnapshot, competitorColor, hasComplexTargets, roundTargetsKML, snapshotToKML, rowKey, type SnapshotRound, type SnapshotRow } from './snapshot';
import { competitorKey } from '@tpg-kit/scoring';
import type { CompetitionFormat, HostLeaderboardRow, HostRound, HostTeam, RoundSnapshot, ScoringSettings } from '@tpg-kit/scoring';

// ─── Fixtures ────────────────────────────────────────────────

const SCORING: ScoringSettings = {
  scorer: 'closest',
  dedupe: 'last',
  formula: { terms: [{ id: 'd', kind: 'distance', enabled: true, maxPoints: 1000, zeroKm: 20000, shape: 'linear' }] },
  ties: { mode: 'standard', tolerance: 0, unit: 'km' },
  teamMode: 'individual',
};

function snap(): RoundSnapshot {
  return {
    generation: {} as RoundSnapshot['generation'],
    targets: [{ input: '10, 20', lineEndInput: '' }],
    targetMode: 'point',
    circleRadius: 500,
    scoring: SCORING,
    threadMessages: [],
    teams: [],
  };
}

function row(name: string, points: number, rank: number, imageUrls: string[] = []): HostLeaderboardRow {
  return {
    name,
    players: [name],
    playerIds: [name],
    coord: { lat: 1, lng: 2 },
    sourceCoords: [{ lat: 1, lng: 2 }],
    distanceKm: 42,
    rank,
    points,
    breakdown: [],
    imageUrls,
  };
}

function locked(index: number, rows: HostLeaderboardRow[]): HostRound {
  return { id: `r${index}`, index, status: 'locked', snapshot: snap(), outcome: { rows, eliminated: [], summary: `R${index} recap` } };
}

const STANDARD: CompetitionFormat = { mode: 'standard' };
const TEAMS: HostTeam[] = [
  { id: 'a', name: 'Alice', memberIds: ['Alice'] },
  { id: 'b', name: 'Bob', memberIds: ['Bob'] },
];

const ROUNDS: HostRound[] = [
  locked(1, [row('Alice', 900, 1, ['https://example.invalid/img1.png']), row('Bob', 700, 2)]),
  locked(2, [row('Bob', 950, 1), row('Alice', 800, 2, ['https://example.invalid/img2.png'])]),
];

const BASE = {
  title: 'Spring Cup',
  rounds: ROUNDS,
  format: STANDARD,
  teams: TEAMS,
  nameOf: (id: string) => id,
  scorer: 'closest' as const,
  lowerWins: false,
  status: 'final' as const,
  generatedAt: 1_700_000_000_000,
};

// ─── Tests ───────────────────────────────────────────────────

describe('buildSnapshot', () => {
  it('bakes title, format label, status, scorer, timestamp', () => {
    const s = buildSnapshot({ ...BASE, includeImages: false });
    expect(s.title).toBe('Spring Cup');
    expect(s.format).toEqual({ mode: 'standard', label: 'Standard' });
    expect(s.status).toBe('final');
    expect(s.scorer).toBe('closest');
    expect(s.generatedAt).toBe(1_700_000_000_000);
    expect(s.schemaVersion).toBe(1);
  });

  it('carries the pre-sampled seed pool and NEVER embeds raw generation settings', () => {
    const gen: RoundSnapshot['generation'] = {
      area: 'countries',
      countryCodes: ['JP'],
      customGeoJson: '',
      customGeoJsonName: '',
      targetMode: 'point',
      targetCount: 3,
      minSeparationKm: 0,
    };
    const withGen = (r: HostRound, g: RoundSnapshot['generation']): HostRound => ({ ...r, snapshot: { ...r.snapshot, generation: g } });

    // The pool arrives pre-sampled (bakePoolSeeds) — buildSnapshot passes it
    // through and leaves the generator settings (and any huge GeoJSON) behind.
    const withPool = buildSnapshot({
      ...BASE,
      rounds: [withGen(ROUNDS[0], gen), ROUNDS[1]],
      includeImages: false,
      poolSeeds: [10.1234, 135.5678, 11, 136],
    });
    expect(withPool.poolSeeds).toEqual([10.1234, 135.5678, 11, 136]);
    expect(withPool.generation).toBeUndefined();

    // No pool sampled (line draw / sampling failed) → neither field appears.
    const without = buildSnapshot({ ...BASE, rounds: [withGen(ROUNDS[0], gen), ROUNDS[1]], includeImages: false });
    expect(without.poolSeeds).toBeUndefined();
    expect(without.generation).toBeUndefined();
    expect(buildSnapshot({ ...BASE, includeImages: false, poolSeeds: [] }).poolSeeds).toBeUndefined();
  });

  it('includes only locked rounds, with parsed target coords', () => {
    const s = buildSnapshot({ ...BASE, includeImages: false });
    expect(s.rounds).toHaveLength(2);
    expect(s.rounds[0].targets[0].coord).toEqual({ lat: 10, lng: 20 });
    expect(s.rounds[0].summary).toBe('R1 recap');
  });

  it('labels targets via locateTarget; unresolvable coords stay unlabelled', () => {
    const s = buildSnapshot({
      ...BASE,
      includeImages: false,
      locateTarget: (c) => (c.lat === 10 ? '🇯🇵 Japan' : undefined),
    });
    expect(s.rounds[0].targets[0].location).toBe('🇯🇵 Japan');
    // Without a locator nothing is labelled (the pre-locator behaviour).
    expect(buildSnapshot({ ...BASE, includeImages: false }).rounds[0].targets[0].location).toBeUndefined();
  });

  it('NEVER leaks raw submission bodies / threadMessages', () => {
    const s = buildSnapshot({ ...BASE, includeImages: true });
    const json = JSON.stringify(s);
    expect(json).not.toContain('threadMessages');
    expect(json).not.toContain('fingerprint');
    // The snapshot has no per-row breakdown/imageUrls plumbing beyond what we bake.
    for (const r of s.rounds)
      for (const row of r.rows) {
        expect(row).not.toHaveProperty('breakdown');
      }
  });

  it('omits screenshots by default, includes them only when opted in', () => {
    const without = buildSnapshot({ ...BASE, includeImages: false });
    expect(without.includeImages).toBe(false);
    expect(JSON.stringify(without)).not.toContain('img1.png');

    const withImages = buildSnapshot({ ...BASE, includeImages: true });
    expect(withImages.includeImages).toBe(true);
    expect(withImages.rounds[0].rows[0].imageUrls).toEqual(['https://example.invalid/img1.png']);
    // Rows without images carry no imageUrls field.
    expect(withImages.rounds[0].rows[1].imageUrls).toBeUndefined();
  });

  it('assigns each competitor a stable color, winner first', () => {
    const s = buildSnapshot({ ...BASE, includeImages: false });
    expect(s.competitors).toHaveLength(2);
    // Bob wins the season (700+950 = 1650 vs Alice 900+800 = 1700)... Alice wins.
    expect(s.competitors[0].name).toBe('Alice');
    expect(s.competitors[0].color).toBe(competitorColor(0));
    expect(s.competitors[1].color).toBe(competitorColor(1));
    // Keys match the host's competitor identity.
    expect(s.competitors.map((c) => c.key)).toContain(competitorKey(['Bob']));
  });

  it('rowKey stays consistent with the baked competitor keys', () => {
    const s = buildSnapshot({ ...BASE, includeImages: false });
    const keys = new Set(s.competitors.map((c) => c.key));
    for (const r of s.rounds) for (const row of r.rows) expect(keys.has(rowKey(row))).toBe(true);
  });

  it('rowKey falls back to a name key for pre-identity snapshots (no playerIds)', () => {
    // A row baked before the player-identity model — no playerIds.
    const legacy = { players: ['Player-a'], name: 'Player-a' } as SnapshotRow;
    expect(rowKey(legacy)).toBe('player-a'); // lowercased name, non-empty
    expect(rowKey({ players: ['A', 'B'] } as SnapshotRow)).toBe('a|b'); // team, order-independent
    expect(rowKey({ players: ['B', 'A'] } as SnapshotRow)).toBe('a|b');
    // A new row keys by its stable ids instead.
    expect(rowKey({ players: ['Player-a'], playerIds: ['p-new'] } as SnapshotRow)).toBe('p-new');
  });

  it('bakes canonical nicknames (via nameOf) for display + tracker matching, not the observed submission name', () => {
    // Came in as "player-a 🔥" but resolves to player p1 whose registry nickname is "Player-a".
    const observed = row('player-a 🔥', 900, 1);
    observed.playerIds = ['p1'];
    const s = buildSnapshot({
      ...BASE,
      rounds: [locked(1, [observed])],
      teams: [{ id: 't', memberIds: ['p1'] }],
      includeImages: false,
      nameOf: (id: string) => (id === 'p1' ? 'Player-a' : id),
    });
    const r0 = s.rounds[0].rows[0];
    expect(r0.players).toEqual(['Player-a']); // the tracker-matchable nickname
    expect(r0.name).toBe('Player-a');
  });

  it('keeps the submitted name when a player is not in the registry (nameOf returns the id)', () => {
    const dropIn = row('Guest', 500, 1);
    dropIn.playerIds = ['unknown-id'];
    const s = buildSnapshot({ ...BASE, includeImages: false, rounds: [locked(1, [dropIn])], teams: [], nameOf: (id: string) => id });
    expect(s.rounds[0].rows[0].players).toEqual(['Guest']);
  });

  it('bakes a "score as" ruling: scored spot, note, and the tie named by baked names', () => {
    const alice: HostLeaderboardRow = {
      ...row('alice-id', 900, 1),
      scoreAs: { tiedWith: [competitorKey(['bob-id'])] },
    };
    const bob: HostLeaderboardRow = {
      ...row('bob-id', 900, 1),
      coord: { lat: 5, lng: 6 },
      scoredAt: { lat: 1, lng: 2 },
      scoreAs: { note: 'same statue', tiedWith: [competitorKey(['alice-id'])] },
    };
    const plain = row('cara-id', 500, 3);
    const s = buildSnapshot({
      ...BASE,
      includeImages: false,
      rounds: [locked(1, [alice, bob, plain])],
      nameOf: (id: string) => ({ 'alice-id': 'Alice', 'bob-id': 'Bob', 'cara-id': 'Cara' })[id] ?? id,
    });
    const [a, b, c] = s.rounds[0].rows;
    expect(a.scoreAs).toEqual({ tiedWith: ['Bob'] });
    expect(a.scoredAt).toBeUndefined();
    expect(b.coord).toEqual({ lat: 5, lng: 6 });
    expect(b.scoredAt).toEqual({ lat: 1, lng: 2 });
    expect(b.scoreAs).toEqual({ note: 'same statue', tiedWith: ['Alice'] });
    // Ordinary rows carry neither key — old boards and new ones look the same.
    expect('scoreAs' in c).toBe(false);
    expect('scoredAt' in c).toBe(false);
  });

  it('bakes cumulative standings and stat tiles', () => {
    const s = buildSnapshot({ ...BASE, includeImages: false });
    expect(s.standings.kind).toBe('standard');
    expect(s.stats.length).toBeGreaterThan(0);
    expect(s.stats.find((t) => t.label === 'Rounds played')?.value).toBe('2');
  });

  it('marks the round at liveRoundIndex as live, and only that one', () => {
    const s = buildSnapshot({ ...BASE, includeImages: false, liveRoundIndex: 2 });
    expect(s.rounds.find((r) => r.index === 2)?.live).toBe(true);
    expect(s.rounds.find((r) => r.index === 1)?.live).toBeUndefined();
  });

  it('builds an empty board (no rounds) without throwing', () => {
    const s = buildSnapshot({ ...BASE, rounds: [], teams: [], includeImages: false });
    expect(s.rounds).toHaveLength(0);
    expect(s.competitors).toHaveLength(0);
    expect(s.standings.kind).toBe('standard');
  });

  it("bakes a drawn round's Fair Draw pointer, but never an undrawn commitment", () => {
    const fair = locked(1, [row('Alice', 900, 1)]);
    fair.snapshot.fairDraw = {
      enabled: true,
      drawTimeUtc: '2030-01-01T00:00',
      seed: 'r1',
      committed: {
        code: 'code-a',
        specHash: 'deadbeef',
        url: 'https://example.invalid/verify?c=code-a',
        roundNumber: 10,
        roundCount: 1,
        drawTimeUtc: '2030-01-01T00:00:00.000Z',
        algo: 'tpg-gen.v1',
      },
      result: { round: 10, roundCount: 1, beaconRandomness: 'ff', derivedSeed: 'ee', matchingRelays: ['a', 'b'], generatedAt: 1 },
    };
    const committedOnly = locked(2, [row('Alice', 800, 1)]);
    committedOnly.snapshot.fairDraw = {
      enabled: true,
      drawTimeUtc: '2030-01-01T00:00',
      seed: 'r2',
      committed: {
        code: 'code-b',
        specHash: 'cafe',
        url: 'https://example.invalid/verify?c=code-b',
        roundNumber: 11,
        roundCount: 1,
        drawTimeUtc: '2030-01-02T00:00:00.000Z',
        algo: 'tpg-gen.v1',
      },
    };
    const s = buildSnapshot({ ...BASE, rounds: [fair, committedOnly], includeImages: false });
    expect(s.rounds.find((r) => r.index === 1)?.fairDraw).toEqual({ code: 'code-a', specHash: 'deadbeef' });
    // Committed but not drawn → no proof pointer (there's nothing to verify yet).
    expect(s.rounds.find((r) => r.index === 2)?.fairDraw).toBeUndefined();
    // The beacon internals never leak into the public snapshot.
    expect(JSON.stringify(s)).not.toContain('derivedSeed');
  });

  it('bakes hiddenTabs only when pages are hidden, and drops rules with a hidden Rules page', () => {
    const rules = { mode: 'markdown' as const, markdown: '# Rules' };
    const all = buildSnapshot({ ...BASE, includeImages: false, rules });
    expect(all.hiddenTabs).toBeUndefined();
    expect(all.rules).toEqual({ kind: 'markdown', markdown: '# Rules' });

    const some = buildSnapshot({ ...BASE, includeImages: false, rules, hiddenTabs: ['map', 'players'] });
    expect(some.hiddenTabs).toEqual(['map', 'players']);
    expect(some.rules).toEqual({ kind: 'markdown', markdown: '# Rules' });

    // Hiding the Rules page keeps the rules content out of the snapshot entirely.
    const noRules = buildSnapshot({ ...BASE, includeImages: false, rules, hiddenTabs: ['rules'] });
    expect(noRules.hiddenTabs).toEqual(['rules']);
    expect(noRules.rules).toBeUndefined();

    // The all-shown default canonicalizes to an absent field.
    expect(buildSnapshot({ ...BASE, includeImages: false, hiddenTabs: [] }).hiddenTabs).toBeUndefined();
  });

  it('bakes the game colour only when set and well-formed', () => {
    expect(buildSnapshot({ ...BASE, includeImages: false }).accent).toBeUndefined();
    expect(buildSnapshot({ ...BASE, includeImages: false, accent: '#22C55E' }).accent).toBe('#22c55e');
    // Anything that isn't #rrggbb never reaches a published board.
    expect(buildSnapshot({ ...BASE, includeImages: false, accent: 'tomato' }).accent).toBeUndefined();
    expect(buildSnapshot({ ...BASE, includeImages: false, accent: '#fff' }).accent).toBeUndefined();
  });

  it('bakes the 5K distance only when it differs from TPG’s 100 m', () => {
    expect(buildSnapshot({ ...BASE, includeImages: false })).not.toHaveProperty('fiveKMeters');
    expect(buildSnapshot({ ...BASE, includeImages: false, fiveKMeters: 100 })).not.toHaveProperty('fiveKMeters');
    expect(buildSnapshot({ ...BASE, includeImages: false, fiveKMeters: 20 }).fiveKMeters).toBe(20);
    expect(buildSnapshot({ ...BASE, includeImages: false, fiveKMeters: 12.6 }).fiveKMeters).toBe(13);
  });

  it('bakes the unit the TPG counts in only when it isn’t km', () => {
    expect(buildSnapshot({ ...BASE, includeImages: false })).not.toHaveProperty('distanceUnit');
    expect(buildSnapshot({ ...BASE, includeImages: false, distanceUnit: 'km' })).not.toHaveProperty('distanceUnit');
    expect(buildSnapshot({ ...BASE, includeImages: false, distanceUnit: 'miles' }).distanceUnit).toBe('miles');
    expect(buildSnapshot({ ...BASE, includeImages: false, distanceUnit: 'parsecs' as 'km' })).not.toHaveProperty('distanceUnit');
  });

  it('passes the upcoming committed draw through for the countdown', () => {
    const s = buildSnapshot({ ...BASE, includeImages: false, upcoming: { drawTimeUtc: '2030-01-01T12:00:00.000Z', code: 'nextRnd' } });
    expect(s.upcoming).toEqual({ drawTimeUtc: '2030-01-01T12:00:00.000Z', code: 'nextRnd' });
    const without = buildSnapshot({ ...BASE, includeImages: false });
    expect(without.upcoming).toBeUndefined();
  });

  it("bakes the host's hand-picked eliminations, and only the ones that landed", () => {
    const cara = competitorKey(['Cara']);
    const ghost = competitorKey(['Ghost']); // stale pick — never actually applied
    const r1: HostRound = {
      ...locked(1, [row('Alice', 900, 1), row('Bob', 700, 2)]),
      manualEliminations: [{ key: cara, reason: 'no submission' }, { key: ghost }],
      outcome: { rows: [row('Alice', 900, 1), row('Bob', 700, 2)], eliminated: [cara], summary: 'R1 recap' },
    };
    const s = buildSnapshot({ ...BASE, rounds: [r1], includeImages: false });
    expect(s.rounds[0].manualEliminated).toEqual([cara]);
    // A round nobody was hand-picked in stays exactly as it was — no new key.
    expect(buildSnapshot({ ...BASE, includeImages: false }).rounds[0].manualEliminated).toBeUndefined();
  });
});

describe('a held round', () => {
  const live = { ...BASE, status: 'live' as const, includeImages: false };
  const held: HostRound = {
    ...locked(3, [row('Alice', 900, 1), row('Bob', 700, 2)]),
    name: 'The finale',
    botRoundId: 'bot-3',
    snapshot: { ...snap(), targets: [{ input: '10, 20', lineEndInput: '' }] },
  };

  it('goes on after the scored rounds with its targets, place names and nothing else', () => {
    const s = buildSnapshot({ ...live, heldRound: held, locateTarget: () => 'Japan' });
    expect(s.rounds[s.rounds.length - 1]).toEqual({
      index: 3,
      name: 'The finale',
      summary: '',
      targetMode: 'point',
      targets: [{ coord: { lat: 10, lng: 20 }, location: 'Japan' }],
      rows: [],
      live: true,
      botRoundId: 'bot-3',
    });
  });

  it("doesn't reach the standings, stats or competitors", () => {
    const without = buildSnapshot(live);
    const s = buildSnapshot({ ...live, heldRound: held });
    expect(s.rounds).toHaveLength(without.rounds.length + 1);
    expect(s.standings).toEqual(without.standings);
    expect(s.stats).toEqual(without.stats);
    expect(s.competitors).toEqual(without.competitors);
  });

  it('puts its target in the KML, with no rows', () => {
    const kml = snapshotToKML(buildSnapshot({ ...live, heldRound: held }));
    expect(kml).toContain('Round 3');
    expect(kml).toContain('20,10');
    expect(kml.split('Alice').length).toBe(snapshotToKML(buildSnapshot(live)).split('Alice').length);
  });

  it('never goes on a finished board', () => {
    expect(buildSnapshot({ ...live, status: 'final', heldRound: held }).rounds.some((r) => r.live)).toBe(false);
  });

  it('needs a target to show', () => {
    const none: HostRound = { ...held, snapshot: { ...snap(), targets: [] } };
    expect(buildSnapshot({ ...live, heldRound: none }).rounds.some((r) => r.live)).toBe(false);
  });
});

describe('snapshotToKML', () => {
  it('emits one folder per round, named "Round N", with the board title as document name', () => {
    const kml = snapshotToKML(buildSnapshot({ ...BASE, includeImages: false }));
    expect(kml).toContain('<?xml version="1.0"');
    expect(kml).toContain('<Document>');
    expect(kml).toContain('<name>Spring Cup</name>');
    expect((kml.match(/<Folder>/g) ?? []).length).toBe(2);
    expect(kml).toContain('<name>Round 1</name>');
    expect(kml).toContain('<name>Round 2</name>');
  });

  it('appends the round name to the folder label when present', () => {
    const named = [{ ...ROUNDS[0], name: 'Europe' }, ROUNDS[1]] as HostRound[];
    const kml = snapshotToKML(buildSnapshot({ ...BASE, rounds: named, includeImages: false }));
    expect(kml).toContain('<name>Round 1 — Europe</name>');
  });

  it('renders the target pin and one podium pin per finisher', () => {
    const kml = snapshotToKML(buildSnapshot({ ...BASE, includeImages: false }));
    // Target is a black coordinate-named pin.
    expect(kml).toContain('<name>10.00000, 20.00000</name>');
    expect(kml).toContain('<styleUrl>#icon-1502-000000</styleUrl>'); // location style
    // Finishers keep clean names (folder order carries rank).
    expect(kml).toContain('<name>Alice</name>');
    expect(kml).toContain('<name>Bob</name>');
    expect(kml).toContain('<styleUrl>#icon-1899-FBC02D</styleUrl>'); // 1st = gold
  });

  it('never embeds screenshots, even when the snapshot opted into images', () => {
    const kml = snapshotToKML(buildSnapshot({ ...BASE, includeImages: true }));
    expect(kml).not.toContain('img1.png');
    expect(kml).not.toContain('gx_media_links');
  });

  it('handles an empty board without throwing', () => {
    const kml = snapshotToKML(buildSnapshot({ ...BASE, rounds: [], teams: [], includeImages: false }));
    expect(kml).toContain('<Document>');
    expect(kml).not.toContain('<Folder>');
  });
});

describe('targets KML (public board download)', () => {
  const round = (over: Partial<SnapshotRound>): SnapshotRound => ({
    index: 3,
    summary: '',
    targetMode: 'point',
    targets: [{ coord: { lat: 10, lng: 20 } }],
    rows: [],
    ...over,
  });

  it('offers the download only for several targets or a line', () => {
    expect(hasComplexTargets(round({}))).toBe(false);
    expect(hasComplexTargets(round({ targets: [] }))).toBe(false);
    expect(
      hasComplexTargets(
        round({
          targets: [{ coord: { lat: 10, lng: 20 } }, { coord: { lat: 30, lng: 40 } }],
        }),
      ),
    ).toBe(true);
    expect(
      hasComplexTargets(
        round({
          targetMode: 'line',
          targets: [{ coord: { lat: 10, lng: 20 }, lineEnd: { lat: 30, lng: 40 } }],
        }),
      ),
    ).toBe(true);
  });

  it('bakes targets only — no submission pins', () => {
    const snapshot = buildSnapshot({ ...BASE, includeImages: false });
    const kml = roundTargetsKML(
      snapshot,
      round({
        targets: [{ coord: { lat: 10, lng: 20 } }, { coord: { lat: 30, lng: 40 } }],
      }),
    );
    expect(kml).toContain('<name>Spring Cup — Round 3 targets</name>');
    expect(kml).toContain('<name>Round 3</name>');
    expect(kml).toContain('<name>10.00000, 20.00000</name>');
    expect(kml).toContain('<name>30.00000, 40.00000</name>');
    // Exactly the two target pins — no submission (podium) placemarks.
    expect((kml.match(/<Placemark>/g) ?? []).length).toBe(2);
    expect(kml).not.toContain('<name>Alice</name>');
    expect(kml).not.toContain('<name>Bob</name>');
  });

  it('renders a line target as a LineString and carries the round name', () => {
    const snapshot = buildSnapshot({ ...BASE, includeImages: false });
    const kml = roundTargetsKML(
      snapshot,
      round({
        name: 'Europe',
        targetMode: 'line',
        targets: [{ coord: { lat: 10, lng: 20 }, lineEnd: { lat: 30, lng: 40 } }],
      }),
    );
    expect(kml).toContain('<name>Round 3 — Europe</name>');
    expect(kml).toContain('<LineString>');
    expect(kml).toContain('<styleUrl>#line-1521-000000</styleUrl>');
  });
});
