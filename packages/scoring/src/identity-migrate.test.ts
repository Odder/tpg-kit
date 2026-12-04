import { describe, it, expect } from 'vitest';
import { migrateIdentity, type IdentityMigrationInput } from './identity-migrate';
import { competitorKey } from './identity';
import type { HostConfig, HostLeaderboardRow, HostRound, ParsedThreadMessage, SubmissionEntry } from './types';

// ─── Fixtures ────────────────────────────────────────────────

function entry(player: string, over: Partial<SubmissionEntry> = {}): SubmissionEntry {
  return {
    // legacy fixture: no playerId yet
    player,
    coord: { lat: 0, lng: 0 },
    sourceLine: 'x',
    viaMention: false,
    ...over,
  } as SubmissionEntry;
}

function msg(username: string, entries: SubmissionEntry[]): ParsedThreadMessage {
  return {
    id: `m-${username}`,
    fingerprint: `f-${username}`,
    username,
    timestamp: '',
    body: '',
    imageUrls: [],
    hasImageIndicator: true,
    excluded: false,
    reviewed: false,
    entries,
  };
}

function blankConfig(id: string, over: Partial<HostConfig> = {}): HostConfig {
  return {
    id,
    name: id,
    generation: {} as HostConfig['generation'],
    message: {} as HostConfig['message'],
    scoring: {} as HostConfig['scoring'],
    ...over,
  };
}

function baseInput(over: Partial<IdentityMigrationInput> = {}): IdentityMigrationInput {
  return {
    players: [],
    configs: [],
    working: blankConfig('w'),
    teams: [],
    thread: [],
    ...over,
  };
}

// ─── Tests ───────────────────────────────────────────────────

describe('migrateIdentity — teams', () => {
  it('converts legacy members[] to memberIds[] and mints one player per name', () => {
    const input = baseInput({
      teams: [{ id: 't1', name: 'Alice + Bob', members: ['Alice', 'Bob'] }] as never,
    });
    const out = migrateIdentity(input);
    expect(out.teams[0].memberIds).toHaveLength(2);
    // auto-name ("Alice + Bob") is dropped so the UI recomputes from nicknames
    expect(out.teams[0].name).toBeUndefined();
    const names = out.players.map((p) => p.nickname).sort();
    expect(names).toEqual(['Alice', 'Bob']);
  });

  it('keeps a genuinely custom team name', () => {
    const input = baseInput({ teams: [{ id: 't1', name: 'Red Team', members: ['Alice', 'Bob'] }] as never });
    expect(migrateIdentity(input).teams[0].name).toBe('Red Team');
  });

  it('reuses the SAME player id for a name across contexts (global registry)', () => {
    const input = baseInput({
      configs: [
        blankConfig('c1', { teams: [{ id: 't1', members: ['Alice'] }] as never }),
        blankConfig('c2', { teams: [{ id: 't2', members: ['Alice'] }] as never }),
      ],
    });
    const out = migrateIdentity(input);
    const id1 = out.configs[0].teams![0].memberIds[0];
    const id2 = out.configs[1].teams![0].memberIds[0];
    expect(id1).toBe(id2);
    expect(out.players).toHaveLength(1);
  });

  it('folds a Cyrillic homoglyph spelling onto the same player', () => {
    const input = baseInput({
      teams: [
        { id: 't1', members: ['Tova'] },
        { id: 't2', members: ['Tоvа'] }, // Cyrillic о + а
      ] as never,
    });
    const out = migrateIdentity(input);
    expect(out.teams[0].memberIds[0]).toBe(out.teams[1].memberIds[0]);
    expect(out.players).toHaveLength(1);
  });
});

describe('migrateIdentity — directory', () => {
  it('folds a legacy Discord handle onto the username of the player matched by name', () => {
    const input = baseInput({
      players: [{ name: 'Alice', discord: '123456789' }] as never,
      teams: [{ id: 't1', members: ['Alice'] }] as never,
    });
    const out = migrateIdentity(input);
    expect(out.players).toHaveLength(1);
    const p = out.players[0];
    expect(p.nickname).toBe('Alice');
    // The Discord handle IS the username now.
    expect(p.username).toBe('123456789');
    expect(out.teams[0].memberIds[0]).toBe(p.id);
  });

  it('keeps the Discord account on an already-migrated player, as every import and restore comes through here', () => {
    const out = migrateIdentity(baseInput({ players: [{ id: 'p1', nickname: 'Alice', username: 'alice', discordUserId: '100000000000000001' }] as never }));
    expect(out.players[0]).toMatchObject({ id: 'p1', discordUserId: '100000000000000001' });
  });
});

describe('migrateIdentity — submissions', () => {
  it('backfills playerId on entries, matching the team member', () => {
    const input = baseInput({
      teams: [{ id: 't1', members: ['Alice'] }] as never,
      thread: [msg('Alice', [entry('Alice')])],
    });
    const out = migrateIdentity(input);
    const teamId = out.teams[0].memberIds[0];
    expect(out.thread[0].entries[0].playerId).toBe(teamId);
  });
});

describe('migrateIdentity — rounds & competitor keys', () => {
  const round: HostRound = {
    id: 'r1',
    index: 1,
    status: 'locked',
    snapshot: {
      generation: {} as never,
      targets: [],
      targetMode: 'point',
      circleRadius: 0,
      scoring: {} as never,
      threadMessages: [msg('Alice', [entry('Alice')])],
      teams: [
        { id: 't1', members: ['Alice'] },
        { id: 't2', members: ['Bob'] },
      ] as never,
    },
    outcome: {
      rows: [
        { name: 'Alice', players: ['Alice'], coord: { lat: 0, lng: 0 }, sourceCoords: [], distanceKm: 1, rank: 1, points: 10, breakdown: [], imageUrls: [] },
        { name: 'Bob', players: ['Bob'], coord: { lat: 0, lng: 0 }, sourceCoords: [], distanceKm: 2, rank: 2, points: 5, breakdown: [], imageUrls: [] },
      ] as never,
      eliminated: ['bob'],
      summary: 'Alice leads. Bob eliminated.',
    },
  };

  it('backfills row.playerIds and remaps eliminated keys to id-keys', () => {
    const input = baseInput({
      configs: [
        blankConfig('c1', {
          rounds: [round],
          teams: [
            { id: 't1', members: ['Alice'] },
            { id: 't2', members: ['Bob'] },
          ] as never,
        }),
      ],
    });
    const out = migrateIdentity(input);
    const outRound = out.configs[0].rounds![0];
    const alice = out.players.find((p) => p.nickname === 'Alice')!;
    const bob = out.players.find((p) => p.nickname === 'Bob')!;

    // Row identity now keyed on ids.
    const aliceRow = outRound.outcome!.rows.find((r) => r.name === 'Alice')!;
    expect(aliceRow.playerIds).toEqual([alice.id]);

    // Eliminated "bob" name-key → Bob's id-key, and it matches the row's key.
    expect(outRound.outcome!.eliminated).toEqual([competitorKey([bob.id])]);
    const bobRow = outRound.outcome!.rows.find((r) => r.name === 'Bob')!;
    expect(competitorKey(bobRow.playerIds)).toBe(outRound.outcome!.eliminated[0]);
  });

  it('remaps a team competitor key ("alice|bob") consistently', () => {
    const roundWithMatch: HostRound = {
      ...round,
      outcome: { ...round.outcome!, matches: [{ a: 'alice', b: 'bob', winner: 'alice' }], eliminated: [] },
    };
    const input = baseInput({ configs: [blankConfig('c1', { rounds: [roundWithMatch] })] });
    const out = migrateIdentity(input);
    const alice = out.players.find((p) => p.nickname === 'Alice')!;
    const bob = out.players.find((p) => p.nickname === 'Bob')!;
    const m = out.configs[0].rounds![0].outcome!.matches![0];
    expect(m.a).toBe(competitorKey([alice.id]));
    expect(m.b).toBe(competitorKey([bob.id]));
    expect(m.winner).toBe(competitorKey([alice.id]));
  });

  it('remaps format.seeds', () => {
    const input = baseInput({ configs: [blankConfig('c1', { rounds: [round], format: { mode: 'gauntlet', seeds: ['alice', 'bob'] } })] });
    const out = migrateIdentity(input);
    const seeds = out.configs[0].format!.seeds!;
    const alice = out.players.find((p) => p.nickname === 'Alice')!;
    expect(seeds[0]).toBe(competitorKey([alice.id]));
  });

  it('reconstructs the live roster from the current round when top-level teams are absent (old exports)', () => {
    // Old exports serialized teams only inside round snapshots; the imported
    // config has no top-level `teams`, so the live roster must be rebuilt.
    const input = baseInput({ configs: [blankConfig('c1', { rounds: [round], currentRoundId: 'r1' })] });
    const out = migrateIdentity(input);
    const cfg = out.configs[0];
    expect(cfg.teams).toHaveLength(2); // Alice + Bob, from the current round's snapshot
    const alice = out.players.find((p) => p.nickname === 'Alice')!;
    const memberIds = cfg.teams!.flatMap((t) => t.memberIds);
    expect(memberIds).toContain(alice.id);
  });
});

// ─── Backfill + dedup fixtures ───────────────────────────────

function idRow(name: string, playerId: string, over: Partial<HostLeaderboardRow> = {}): HostLeaderboardRow {
  return {
    name,
    players: [name],
    playerIds: [playerId],
    coord: { lat: 0, lng: 0 },
    sourceCoords: [],
    distanceKm: 1,
    rank: 1,
    points: 10,
    breakdown: [],
    imageUrls: [],
    ...over,
  } as HostLeaderboardRow;
}

function lockedRound(id: string, rows: HostLeaderboardRow[]): HostRound {
  return {
    id,
    index: 1,
    status: 'locked',
    snapshot: {
      generation: {} as never,
      targets: [],
      targetMode: 'point',
      circleRadius: 0,
      scoring: {} as never,
      threadMessages: [],
      teams: [],
    },
    outcome: { rows, eliminated: [], summary: '' },
  };
}

describe('migrateIdentity — no auto create / merge / delete (repair is manual)', () => {
  it('does NOT backfill a player that only appears id-stamped on a frozen row', () => {
    // Registry repair now lives on the Setup page ("Create player list from
    // submissions"), NOT silently on load — an id-only row leaves the registry be.
    const input = baseInput({ players: [], configs: [blankConfig('c1', { rounds: [lockedRound('r1', [idRow('Ghost', 'p-ghost')])] })] });
    expect(migrateIdentity(input).players.find((p) => p.id === 'p-ghost')).toBeUndefined();
  });

  it('does NOT merge two id-stamped players with the same nickname (never deletes)', () => {
    const input = baseInput({
      players: [
        { id: 'a', nickname: 'Alice' },
        { id: 'b', nickname: 'Alice' },
      ] as never,
    });
    expect(migrateIdentity(input).players).toHaveLength(2);
  });

  it('never mints a phantom player for an orphan id in a competitor key', () => {
    const round: HostRound = {
      ...lockedRound('r1', [idRow('Alice', 'p-alice')]),
      outcome: { rows: [idRow('Alice', 'p-alice')], eliminated: ['p-orphan'], summary: '' },
    };
    const out = migrateIdentity(baseInput({ players: [], configs: [blankConfig('c1', { rounds: [round] })] }));
    expect(out.players).toHaveLength(0); // no backfill, no phantom
    expect(out.configs[0].rounds![0].outcome!.eliminated).toEqual(['p-orphan']); // key kept as-is
  });
});

describe('migrateIdentity — idempotency', () => {
  it('is a no-op on already-migrated data (structurally stable)', () => {
    const input = baseInput({
      players: [{ id: 'p-alice', nickname: 'Alice', username: 'alice_1' }] as never,
      teams: [{ id: 't1', memberIds: ['p-alice'] }] as never,
      thread: [msg('Alice', [entry('Alice', { playerId: 'p-alice' })])],
    });
    const once = migrateIdentity(input);
    const twice = migrateIdentity({ ...input, players: once.players, teams: once.teams, thread: once.thread });
    expect(twice.teams).toEqual(once.teams);
    expect(twice.thread[0].entries[0].playerId).toBe('p-alice');
    expect(twice.players.find((p) => p.id === 'p-alice')?.username).toBe('alice_1');
    // No duplicate player minted.
    expect(twice.players.filter((p) => p.id === 'p-alice')).toHaveLength(1);
  });
});
