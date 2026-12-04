import { describe, it, expect } from 'vitest';
import { contextToStandard, contextToStandardYaml, TPG_STD_VERSION } from './context-to-standard';
import { competitorKey } from '@tpg-kit/scoring';
import type { CompetitionFormat, HostLeaderboardRow, HostRound, HostTeam, RoundSnapshot } from '@tpg-kit/scoring';

// ─── Fixtures ────────────────────────────────────────────────

function snap(targets = [{ input: '10, 20', lineEndInput: '' }], targetMode: RoundSnapshot['targetMode'] = 'point', circleRadius = 500): RoundSnapshot {
  return {
    generation: {} as RoundSnapshot['generation'],
    targets,
    targetMode,
    circleRadius,
    scoring: {} as RoundSnapshot['scoring'],
    threadMessages: [],
    teams: [],
  };
}

function soloRow(name: string, points: number, rank: number, imageUrls: string[] = []): HostLeaderboardRow {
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

function teamRow(players: string[], coords: { lat: number; lng: number }[], points: number, rank: number): HostLeaderboardRow {
  return {
    name: players.join(' + '),
    players,
    playerIds: players,
    coord: coords[0],
    sourceCoords: coords,
    distanceKm: 10,
    rank,
    points,
    breakdown: [],
    imageUrls: [],
  };
}

function locked(index: number, rows: HostLeaderboardRow[], s = snap(), lockedAt = 1_700_000_000_000 + index): HostRound {
  return { id: `r${index}`, index, status: 'locked', snapshot: s, outcome: { rows, eliminated: [], summary: '' }, lockedAt };
}

const STANDARD: CompetitionFormat = { mode: 'standard' };
const TEAMS: HostTeam[] = [
  { id: 'a', name: 'Alice', memberIds: ['Alice'] },
  { id: 'b', name: 'Bob', memberIds: ['Bob'] },
];

const BASE = {
  id: 'game_1',
  title: 'Spring Cup',
  format: STANDARD,
  teams: TEAMS,
  teamMode: 'individual' as const,
  status: 'final' as const,
  generatedAt: 1_700_000_000_000,
  nameOf: (id: string) => id,
};

// ─── Tests ───────────────────────────────────────────────────

describe('players from the TPG bot', () => {
  const ACCOUNT = '123456789012345678';
  const OTHER = '876543' + '210987' + '654321';
  const botRow = (id: string, name: string, points: number, rank: number) => ({ ...soloRow(name, points, rank), playerIds: [id] });

  it('keeps Discord accounts out of the document, with submissions still resolving', () => {
    const doc = contextToStandard({
      ...BASE,
      nameOf: (id: string) => (id === `p-d-${ACCOUNT}` ? 'Sam' : id),
      teams: [{ id: 't', memberIds: [`p-d-${ACCOUNT}`, `p-d-${OTHER}`] }],
      rounds: [locked(1, [botRow(`p-d-${ACCOUNT}`, 'Sam', 900, 1), botRow(`p-d-${OTHER}`, 'Alex', 800, 2)])],
    });
    const text = JSON.stringify(doc);
    expect(text).not.toContain(ACCOUNT);
    expect(text).not.toContain(OTHER);
    const { participants, rounds } = doc.subSeasons[0];
    const ids = new Set(participants.map((participant) => participant.id));
    for (const submission of rounds[0].submissions) expect(ids.has(submission.by)).toBe(true);
  });

  it('masks a numeric username wherever a name shows, the same one throughout', () => {
    const doc = contextToStandard({
      ...BASE,
      teams: [{ id: 't', memberIds: ['p-num', 'p-pat'] }],
      teamMode: 'all',
      nameOf: (id: string) => (id === 'p-num' ? ACCOUNT : 'Pat'),
      rounds: [
        locked(1, [
          {
            ...teamRow(
              [ACCOUNT, 'Pat'],
              [
                { lat: 1, lng: 2 },
                { lat: 3, lng: 4 },
              ],
              64,
              1,
            ),
            playerIds: ['p-num', 'p-pat'],
            name: `${ACCOUNT} + Pat`,
          },
        ]),
      ],
    });
    expect(JSON.stringify(doc)).not.toContain(ACCOUNT);
    const [participant] = doc.subSeasons[0].participants;
    expect(participant.members).toEqual(['player-1', 'Pat']);
    expect(doc.subSeasons[0].rounds[0].submissions[0].photos.map((photo) => photo.by)).toEqual(['player-1', 'Pat']);
  });

  it('masks a solo player known only by a numeric username', () => {
    const doc = contextToStandard({
      ...BASE,
      teams: [{ id: 't', memberIds: ['p-num'] }],
      nameOf: () => ACCOUNT,
      rounds: [locked(1, [{ ...soloRow(ACCOUNT, 900, 1), playerIds: ['p-num'] }])],
    });
    expect(JSON.stringify(doc)).not.toContain(ACCOUNT);
    expect(doc.subSeasons[0].participants[0]).toEqual({ id: 'p-num', name: 'player-1' });
  });

  it("resolves a team's submission, whichever way its plain ids sort", () => {
    // Numbered in the order they're met, so these sort the other way round once they're plain.
    const high = `p-d-${OTHER}`;
    const low = `p-d-${ACCOUNT}`;
    const doc = contextToStandard({
      ...BASE,
      teams: [{ id: 't', memberIds: [high, low] }],
      teamMode: 'all',
      nameOf: (id: string) => (id === high ? 'Alex' : 'Sam'),
      rounds: [
        locked(1, [
          {
            ...teamRow(
              ['Alex', 'Sam'],
              [
                { lat: 1, lng: 2 },
                { lat: 3, lng: 4 },
              ],
              64,
              1,
            ),
            playerIds: [high, low],
          },
        ]),
      ],
    });
    const { participants, rounds } = doc.subSeasons[0];
    expect(participants.map((participant) => participant.id)).toContain(rounds[0].submissions[0].by);
    expect(participants).toHaveLength(1);
    expect(JSON.stringify(doc)).not.toContain(OTHER);
  });
});

describe('contextToStandard', () => {
  it('produces the subSeasons-shaped root (participants/rounds live under a subseason)', () => {
    const g = contextToStandard({ ...BASE, rounds: [locked(1, [soloRow('Alice', 900, 1), soloRow('Bob', 700, 2)])] });
    expect(g.tpgVersion).toBe(TPG_STD_VERSION);
    expect(g.mode).toBe('standard');
    expect(g).not.toHaveProperty('participants');
    expect(g).not.toHaveProperty('rounds');
    expect(g.subSeasons).toHaveLength(1);
    expect(g.subSeasons[0].id).toBe('A');
    expect(g.subSeasons[0].participants.map((p) => p.name).sort()).toEqual(['Alice', 'Bob']);
    expect(g.subSeasons[0].rounds).toHaveLength(1);
  });

  it('solo players carry no members; submissions reference an existing participant id', () => {
    const g = contextToStandard({ ...BASE, rounds: [locked(1, [soloRow('Alice', 900, 1)])] });
    const p = g.subSeasons[0].participants[0];
    expect(p.members).toBeUndefined();
    const sub = g.subSeasons[0].rounds[0].submissions[0];
    expect(sub.by).toBe(competitorKey(['Alice']));
    expect(g.subSeasons[0].participants.some((part) => part.id === sub.by)).toBe(true);
    expect(sub.score).toBe(900);
    expect(sub.rank).toBe(1);
    expect(sub.ext).toEqual({ distanceKm: 42 });
  });

  it('uses { lat, lon } (never lng) for targets and photo locations', () => {
    const g = contextToStandard({ ...BASE, rounds: [locked(1, [soloRow('Alice', 900, 1)])] });
    const round = g.subSeasons[0].rounds[0];
    expect(round.targets[0]).toEqual({ type: 'point', at: { lat: 10, lon: 20 } });
    expect(round.submissions[0].photos[0].at).toEqual({ lat: 1, lon: 2 });
    expect(JSON.stringify(g)).not.toContain('"lng"');
  });

  it('never exports a photo url, even when a screenshot exists (no PII)', () => {
    const g = contextToStandard({ ...BASE, rounds: [locked(1, [soloRow('Alice', 900, 1, ['https://cdn/x.png'])])] });
    const photo = g.subSeasons[0].rounds[0].submissions[0].photos[0];
    expect(photo).not.toHaveProperty('url');
    expect(JSON.stringify(g)).not.toContain('cdn/x.png');
  });

  it('maps a midpoint team to one aggregated submission with per-member photos', () => {
    const team: HostTeam[] = [{ id: 't', name: 'Red', memberIds: ['Kevin', 'Alice'] }];
    const g = contextToStandard({
      ...BASE,
      teams: team,
      teamMode: 'all',
      rounds: [
        locked(1, [
          teamRow(
            ['Kevin', 'Alice'],
            [
              { lat: 1, lng: 2 },
              { lat: 3, lng: 4 },
            ],
            64,
            1,
          ),
        ]),
      ],
    });
    const participant = g.subSeasons[0].participants[0];
    expect(participant.members).toEqual(['Kevin', 'Alice']);
    const sub = g.subSeasons[0].rounds[0].submissions[0];
    expect(sub.aggregate).toBe('midpoint');
    expect(sub.photos).toHaveLength(2);
    expect(sub.photos.map((p) => p.by)).toEqual(['Kevin', 'Alice']);
    expect(sub.by).toBe(participant.id);
  });

  it('represents a circle target as a centre point with the radius in ext', () => {
    const g = contextToStandard({ ...BASE, rounds: [locked(1, [soloRow('Alice', 900, 1)], snap([{ input: '10, 20', lineEndInput: '' }], 'circle', 750))] });
    expect(g.subSeasons[0].rounds[0].targets[0]).toEqual({ type: 'point', at: { lat: 10, lon: 20 }, ext: { shape: 'circle', radiusKm: 750 } });
  });

  it('represents a line target as a 2-point path', () => {
    const g = contextToStandard({ ...BASE, rounds: [locked(1, [soloRow('Alice', 900, 1)], snap([{ input: '10, 20', lineEndInput: '30, 40' }], 'line'))] });
    expect(g.subSeasons[0].rounds[0].targets[0]).toEqual({
      type: 'line',
      path: [
        { lat: 10, lon: 20 },
        { lat: 30, lon: 40 },
      ],
    });
  });

  it('omits endsAt while live, sets it when final', () => {
    const rounds = [locked(1, [soloRow('Alice', 900, 1)])];
    expect(contextToStandard({ ...BASE, status: 'final', rounds }).endsAt).toBeTruthy();
    expect(contextToStandard({ ...BASE, status: 'live', rounds }).endsAt).toBeNull();
  });

  it('serializes to YAML with no `null` for omitted optionals (season absent, not null)', () => {
    const yaml = contextToStandardYaml({ ...BASE, rounds: [locked(1, [soloRow('Alice', 900, 1)])] });
    expect(yaml).toContain('tpgVersion: "0.2.0"');
    expect(yaml).toContain('subSeasons:');
    expect(yaml).not.toContain('season: null');
  });
});
