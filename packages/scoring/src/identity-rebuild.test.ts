import { describe, it, expect } from 'vitest';
import { rebuildIdentity } from './identity-rebuild';
import { competitorKey } from './identity';
import type { HostConfig, HostPlayer, HostRound, ParsedThreadMessage } from './types';

const entry = (playerId: string, player: string) => ({
  playerId,
  player,
  coord: { lat: 0, lng: 0 },
  sourceLine: `${player} 0,0`,
  viaMention: false,
});

const msg = (id: string, entries: ReturnType<typeof entry>[]): ParsedThreadMessage => ({
  id,
  username: entries[0]?.player ?? 'x',
  timestamp: '',
  body: '',
  imageUrls: [],
  hasImageIndicator: false,
  fingerprint: `fp-${id}`,
  entries,
  excluded: false,
  reviewed: false,
});

const lockedRound = (id: string, index: number, rows: { name: string; playerId: string; points: number }[]): HostRound => ({
  id,
  index,
  status: 'locked',
  snapshot: {
    generation: { area: 'world' } as HostConfig['generation'],
    targets: [],
    targetMode: 'point',
    circleRadius: 500,
    scoring: { scorer: 'closest', dedupe: 'last', formula: { terms: [] } } as HostConfig['scoring'],
    threadMessages: rows.map((r, i) => msg(`${id}-m${i}`, [entry(r.playerId, r.name)])),
    teams: rows.map((r) => ({ id: `${id}-t-${r.playerId}`, memberIds: [r.playerId] })),
  },
  outcome: {
    rows: rows.map((r) => ({
      name: r.name,
      players: [r.name],
      playerIds: [r.playerId],
      coord: { lat: 0, lng: 0 },
      sourceCoords: [{ lat: 0, lng: 0 }],
      distanceKm: 1,
      rank: 1,
      points: r.points,
      breakdown: [],
      imageUrls: [],
    })),
    eliminated: [],
    summary: '',
  },
  lockedAt: 1,
});

describe('rebuildIdentity — duplicate players from the id migration', () => {
  // "Larkspur" was tagged with a DIFFERENT id in each round (the migration bug):
  // two registry rows, two competitors, a split score.
  const players: HostPlayer[] = [
    { id: 'larkspur-1', nickname: 'Larkspur' },
    { id: 'larkspur-2', nickname: 'Larkspur' },
    { id: 'gribble', nickname: 'Gribble' },
  ];
  const config = (): HostConfig => ({
    id: 'ctx',
    name: 'Japan TPG',
    generation: { area: 'world' } as HostConfig['generation'],
    message: { template: '', targetLine: '', coordPrecision: 5 },
    scoring: { scorer: 'closest', dedupe: 'last', formula: { terms: [] } } as HostConfig['scoring'],
    teams: [
      { id: 't1', memberIds: ['larkspur-1'] },
      { id: 't2', memberIds: ['larkspur-2'] },
      { id: 't3', memberIds: ['gribble'] },
    ],
    rounds: [
      lockedRound('r1', 1, [
        { name: 'Larkspur', playerId: 'larkspur-1', points: 100 },
        { name: 'Gribble', playerId: 'gribble', points: 90 },
      ]),
      lockedRound('r2', 2, [
        { name: 'Larkspur', playerId: 'larkspur-2', points: 80 },
        { name: 'Gribble', playerId: 'gribble', points: 70 },
      ]),
    ],
  });

  it('collapses the same-name duplicates into ONE player', () => {
    const { players: rebuilt, stats } = rebuildIdentity(config(), players);
    const larkspurs = rebuilt.filter((p) => p.nickname === 'Larkspur');
    expect(larkspurs).toHaveLength(1);
    expect(stats.merged).toBe(1);
    expect(rebuilt).toHaveLength(2); // Larkspur + Gribble
  });

  it('re-links every round so Larkspur is one competitor across both', () => {
    const { config: out } = rebuildIdentity(config(), players);
    const r1Larkspur = out.rounds![0].outcome!.rows.find((r) => r.name === 'Larkspur')!.playerIds[0];
    const r2Larkspur = out.rounds![1].outcome!.rows.find((r) => r.name === 'Larkspur')!.playerIds[0];
    expect(r1Larkspur).toBe(r2Larkspur); // same id → standings now sum 100 + 80
    // Snapshot submission entries re-link too.
    const snapId = out.rounds![1].snapshot.threadMessages[0].entries[0].playerId;
    expect(snapId).toBe(r2Larkspur);
  });

  it('collapses the duplicate roster teams', () => {
    const { config: out } = rebuildIdentity(config(), players);
    const keys = new Set(out.teams!.map((t) => competitorKey(t.memberIds)));
    expect(out.teams).toHaveLength(2); // was 3 (two Larkspur teams → one)
    expect(keys.size).toBe(2);
  });

  it('is idempotent — a second rebuild changes nothing', () => {
    const first = rebuildIdentity(config(), players);
    const second = rebuildIdentity(first.config, first.players);
    expect(second.stats.merged).toBe(0);
    expect(second.players).toHaveLength(first.players.length);
  });
});

describe('rebuildIdentity — alias groups (different names, same person)', () => {
  // "Harbor Atlas" posted as "Meadow Compass" for some rounds.
  const players: HostPlayer[] = [
    { id: 'atlas', nickname: 'Harbor Atlas' },
    { id: 'compass', nickname: 'Meadow Compass' },
  ];
  const config: HostConfig = {
    id: 'ctx',
    name: 'TPG',
    generation: { area: 'world' } as HostConfig['generation'],
    message: { template: '', targetLine: '', coordPrecision: 5 },
    scoring: { scorer: 'closest', dedupe: 'last', formula: { terms: [] } } as HostConfig['scoring'],
    teams: [
      { id: 't1', memberIds: ['atlas'] },
      { id: 't2', memberIds: ['compass'] },
    ],
    rounds: [
      lockedRound('r1', 1, [{ name: 'Harbor Atlas', playerId: 'atlas', points: 50 }]),
      lockedRound('r2', 2, [{ name: 'Meadow Compass', playerId: 'compass', points: 60 }]),
    ],
  };

  it('leaves them separate without an alias group', () => {
    const { players: rebuilt } = rebuildIdentity(config, players);
    expect(rebuilt).toHaveLength(2);
  });

  it('merges them into one player (with the alias) when told they are the same', () => {
    const { players: rebuilt, config: out } = rebuildIdentity(config, players, {
      aliasGroups: [['Harbor Atlas', 'Meadow Compass']],
    });
    expect(rebuilt).toHaveLength(1);
    const p = rebuilt[0];
    expect(p.nickname).toBe('Harbor Atlas');
    expect(p.aliases).toContain('Meadow Compass');
    // Both rounds now credit the same competitor.
    const r1 = out.rounds![0].outcome!.rows[0].playerIds[0];
    const r2 = out.rounds![1].outcome!.rows[0].playerIds[0];
    expect(r1).toBe(r2);
  });
});

describe('rebuildIdentity — dangling ids and unknown submitters', () => {
  it('re-links a submission whose playerId has no registry row (by name)', () => {
    const players: HostPlayer[] = [{ id: 'real-kv46', nickname: 'KV46' }];
    const config: HostConfig = {
      id: 'ctx',
      name: 'TPG',
      generation: { area: 'world' } as HostConfig['generation'],
      message: { template: '', targetLine: '', coordPrecision: 5 },
      scoring: { scorer: 'closest', dedupe: 'last', formula: { terms: [] } } as HostConfig['scoring'],
      teams: [],
      // The live entry carries a DEAD id but the right name.
      threadMessages: [msg('m1', [entry('ghost-id', 'KV46')])],
      rounds: [],
    };
    const { config: out, stats } = rebuildIdentity(config, players);
    expect(out.threadMessages![0].entries[0].playerId).toBe('real-kv46');
    expect(stats.entriesRelinked).toBe(1);
  });
});
