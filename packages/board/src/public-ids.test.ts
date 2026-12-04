import { describe, expect, it } from 'vitest';
import { buildSnapshot, rowKey, snapshotToKML } from './snapshot';
import { livePlayerId } from './live-feed';
import { assertNoDiscordIds, bakePublicIds, mintBoardSalt } from './public-ids';
import { competitorKey } from '@tpg-kit/scoring';
import type { CompetitionFormat, HostLeaderboardRow, HostPlayer, HostRound, HostTeam, RoundSnapshot, ScoringSettings } from '@tpg-kit/scoring';
import type { ParsedThreadMessage } from '@tpg-kit/import';

// The canary: real Discord ids all over the inputs, and none of them may survive the bake.

const SAM = '100000000000000001';
const ROWAN = '100000000000000002';
const NOAH = '100000000000000003';
/** Linked to an account after the fact: a plain id with a Discord id on the player. */
const MIA = '100000000000000004';
/** A bot-minted player who has since gone from the registry. */
const GHOST = '100000000000000005';
const ALL = [SAM, ROWAN, NOAH, MIA, GHOST];

const id = (account: string) => `p-d-${account}`;
const PLAYERS: HostPlayer[] = [
  { id: id(SAM), username: 'sam_example', nickname: 'Sam', discordUserId: SAM },
  { id: id(ROWAN), username: 'rowan_example', nickname: 'Rowan', discordUserId: ROWAN },
  { id: id(NOAH), username: 'noah_example', nickname: 'Noah', discordUserId: NOAH },
  { id: 'p-mia', username: 'mia_example', nickname: 'Mia', discordUserId: MIA },
  { id: 'p-pat', username: 'pat_example', nickname: 'Pat' },
];
const NAMES = new Map(PLAYERS.map((p) => [p.id, p.nickname!]));
const nameOf = (playerId: string) => NAMES.get(playerId) ?? playerId;

const SCORING: ScoringSettings = {
  scorer: 'closest',
  dedupe: 'last',
  formula: { terms: [{ id: 'd', kind: 'distance', enabled: true, maxPoints: 1000, zeroKm: 20000, shape: 'linear' }] },
  ties: { mode: 'standard', tolerance: 0, unit: 'km' },
  teamMode: 'individual',
};

const row = (playerIds: string[], players: string[], points: number, rank: number, extra: Partial<HostLeaderboardRow> = {}): HostLeaderboardRow => ({
  name: players.join(' + '),
  players,
  playerIds,
  coord: { lat: 1, lng: 2 },
  sourceCoords: [{ lat: 1, lng: 2 }],
  distanceKm: 42,
  rank,
  points,
  breakdown: [],
  imageUrls: [],
  ...extra,
});

const message = (playerId: string): ParsedThreadMessage => ({
  id: `m-${playerId}`,
  fingerprint: playerId,
  username: 'someone',
  timestamp: '',
  body: '',
  imageUrls: [],
  hasImageIndicator: false,
  entries: [{ playerId, player: nameOf(playerId), coord: { lat: 1, lng: 2 }, sourceLine: '', viaMention: false }],
  excluded: false,
  reviewed: true,
  immune: true,
  bonuses: { flair: 1 },
});

const TEAMS: HostTeam[] = [
  { id: 't1', name: 'Tigers', memberIds: [id(SAM), id(ROWAN)] },
  { id: 't2', memberIds: [id(NOAH), 'p-mia'] },
  { id: 't3', memberIds: ['p-pat'] },
];

function snap(): RoundSnapshot {
  return {
    generation: {} as RoundSnapshot['generation'],
    targets: [{ input: '10, 20', lineEndInput: '' }],
    targetMode: 'point',
    circleRadius: 500,
    scoring: SCORING,
    threadMessages: [message(id(SAM)), message('p-mia'), message(id(GHOST))],
    teams: TEAMS,
  };
}

function round(index: number): HostRound {
  const teamSam = competitorKey([id(SAM), id(ROWAN)]);
  const teamNoah = competitorKey([id(NOAH), 'p-mia']);
  return {
    id: `r${index}`,
    index,
    status: 'locked',
    snapshot: snap(),
    botRoundId: `bot-round-${index}`,
    manualEliminations: [{ key: teamNoah, reason: 'no-show' }],
    outcome: {
      rows: [
        row([id(SAM), id(ROWAN)], ['Sam', 'Rowan'], 900, 1, { scoreAs: { tiedWith: [teamNoah], note: 'tied by the host' } }),
        row([id(NOAH), 'p-mia'], ['Noah', 'Mia'], 800, 2),
        row(['p-pat'], ['Pat'], 700, 3),
        row([id(GHOST)], ['Ghost'], 600, 4),
      ],
      eliminated: [teamNoah],
      summary: `R${index} recap, out: ${id(GHOST)}`,
      matches: [{ a: teamSam, b: teamNoah, winner: teamSam, aPoints: 900, bPoints: 800 }],
    },
  };
}

const FORMAT: CompetitionFormat = { mode: 'gauntlet', seeds: [competitorKey([id(SAM), id(ROWAN)])] };

async function bake(liveFeed?: boolean) {
  const salt = mintBoardSalt();
  const rounds = [round(1), round(2)];
  const publicIds = await bakePublicIds(PLAYERS, rounds, TEAMS, FORMAT, salt);
  const snapshot = buildSnapshot({
    title: 'Canary',
    rounds,
    format: FORMAT,
    teams: TEAMS,
    nameOf,
    scorer: 'closest',
    lowerWins: false,
    status: 'live',
    includeImages: false,
    generatedAt: 1,
    scoring: SCORING,
    publicIds,
    ...(liveFeed ? { liveFeed: true } : {}),
  });
  return { snapshot, salt, publicIds };
}

describe('a board with players from the TPG bot', () => {
  it('has no Discord id anywhere in what it publishes', async () => {
    const { snapshot } = await bake(true);
    const text = JSON.stringify(snapshot);
    const kml = snapshotToKML(snapshot);
    for (const account of ALL) {
      expect(text).not.toContain(account);
      expect(kml).not.toContain(account);
    }
    expect(text).not.toContain('p-d-');
    expect(kml).not.toContain('p-d-');
  });

  it('keeps standings and rows pointing at the same competitors', async () => {
    const { snapshot } = await bake();
    const keys = new Set(snapshot.competitors.map((c) => c.key));
    for (const r of snapshot.rounds) {
      for (const each of r.rows) expect(keys.has(rowKey(each))).toBe(true);
    }
    expect(snapshot.standings.kind).toBe('gauntlet');
    if (snapshot.standings.kind === 'gauntlet') {
      for (const standing of snapshot.standings.rows) expect(keys.has(standing.key)).toBe(true);
    }
  });

  it('agrees with the id a live post would carry', async () => {
    const { snapshot, salt } = await bake();
    const samRow = snapshot.rounds[0].rows[0];
    const expected = await livePlayerId(SAM, salt);
    expect(samRow.playerIds).toContain(expected);
    // Parallel to the names, not re-sorted by the remap.
    expect(samRow.players[samRow.playerIds.indexOf(expected)]).toBe('Sam');
  });

  it('remaps a player linked to an account after the fact, and leaves everyone else alone', async () => {
    const { snapshot, salt } = await bake();
    const miaRow = snapshot.rounds[0].rows[1];
    expect(miaRow.playerIds).toContain(await livePlayerId(MIA, salt));
    expect(snapshot.rounds[0].rows[2].playerIds).toEqual(['p-pat']);
  });

  it('remaps eliminations, matches, hand-picked cuts and marks', async () => {
    const { snapshot, salt } = await bake();
    const r = snapshot.rounds[0];
    const noahKey = competitorKey([await livePlayerId(NOAH, salt), await livePlayerId(MIA, salt)]);
    expect(r.manualEliminated).toEqual([noahKey]);
    expect(r.matches?.[0].b).toBe(noahKey);
    expect(r.rows[0].scoreAs).toEqual({ note: 'tied by the host', tiedWith: ['Noah + Mia'] });
  });

  it('uses the same ids from one publish to the next, as the salt stays', async () => {
    const salt = mintBoardSalt();
    const first = await bakePublicIds(PLAYERS, [round(1)], TEAMS, FORMAT, salt);
    const again = await bakePublicIds(PLAYERS, [round(1)], TEAMS, FORMAT, salt);
    expect([...again.byId]).toEqual([...first.byId]);
  });

  it('gives a different board different ids', async () => {
    const one = await bakePublicIds(PLAYERS, [round(1)], TEAMS, FORMAT, mintBoardSalt());
    const two = await bakePublicIds(PLAYERS, [round(1)], TEAMS, FORMAT, mintBoardSalt());
    expect(one.byId.get(id(SAM))).not.toBe(two.byId.get(id(SAM)));
  });

  it('bakes the roster for the live feed in board ids', async () => {
    const { snapshot, salt } = await bake(true);
    expect(snapshot.liveFeed?.teams[0]).toEqual({ name: 'Tigers', memberIds: [await livePlayerId(SAM, salt), await livePlayerId(ROWAN, salt)] });
    expect(snapshot.liveFeed?.teams[2]).toEqual({ memberIds: ['p-pat'] });
    // A linked player's board id is the id their posts carry, so nobody needs mapping.
    expect(snapshot.liveFeed?.players).toEqual({});
  });

  it('bakes the bot round id on a round that has one', async () => {
    const { snapshot } = await bake();
    expect(snapshot.rounds.map((r) => r.botRoundId)).toEqual(['bot-round-1', 'bot-round-2']);
  });

  it('leaves out the feed when the live round is off', async () => {
    const { snapshot } = await bake(false);
    expect(snapshot.liveFeed).toBeUndefined();
  });

  it('hands over the round in play in board ids, and nothing from its rows', async () => {
    const salt = mintBoardSalt();
    const rounds = [round(1)];
    const inPlay = round(2);
    const publicIds = await bakePublicIds(PLAYERS, [...rounds, inPlay], TEAMS, FORMAT, salt);
    const snapshot = buildSnapshot({
      title: 'Canary',
      rounds,
      format: FORMAT,
      teams: TEAMS,
      nameOf,
      scorer: 'closest',
      lowerWins: false,
      status: 'live',
      includeImages: false,
      generatedAt: 1,
      scoring: SCORING,
      publicIds,
      liveFeed: true,
      inPlay,
    });
    expect(snapshot.rounds).toHaveLength(1);
    expect(snapshot.liveFeed?.handGiven).toEqual({
      botRoundId: 'bot-round-2',
      index: 2,
      marks: {},
      immune: [await livePlayerId(GHOST, salt)],
      manualEliminated: [competitorKey([await livePlayerId(NOAH, salt), await livePlayerId(MIA, salt)])],
    });
    const text = JSON.stringify(snapshot);
    for (const account of ALL) expect(text).not.toContain(account);
  });

  it('hides a player known only by a numeric username', async () => {
    const numeric = '100000000000000006';
    const players: HostPlayer[] = [{ id: 'p-num', username: numeric }];
    const teams: HostTeam[] = [{ id: 't', memberIds: ['p-num'] }];
    const r = {
      ...round(1),
      manualEliminations: undefined,
      outcome: { rows: [row(['p-num'], [numeric], 500, 1)], eliminated: [], summary: '' },
      snapshot: { ...snap(), teams, threadMessages: [] },
    };
    const publicIds = await bakePublicIds(players, [r], teams, { mode: 'standard' }, mintBoardSalt());
    const snapshot = buildSnapshot({
      title: 'x',
      rounds: [r],
      format: { mode: 'standard' },
      teams,
      nameOf: () => numeric,
      scorer: 'closest',
      lowerWins: false,
      status: 'live',
      includeImages: false,
      generatedAt: 1,
      publicIds,
    });
    expect(JSON.stringify(snapshot)).not.toContain(numeric);
  });
});

describe('the last check before publishing', () => {
  const noIds = { byId: new Map(), live: new Map(), accounts: new Set([SAM]) };

  it('refuses any id still holding a bot id or a known account', () => {
    expect(() => assertNoDiscordIds({ competitors: [{ key: `p-d-${SAM}` }] }, undefined)).toThrow(/Discord id/);
    expect(() => assertNoDiscordIds({ rounds: [{ rows: [{ playerIds: [SAM] }] }] }, noIds)).toThrow(/Discord id/);
    expect(() => assertNoDiscordIds({ rounds: [{ matches: [{ a: 'x', b: `p-h-1|${SAM}`, winner: null }] }] }, noIds)).toThrow(/Discord id/);
    expect(() => assertNoDiscordIds({ liveFeed: { teams: [{ memberIds: [`p-d-${SAM}`] }] } }, undefined)).toThrow(/Discord id/);
    expect(() => assertNoDiscordIds({ liveFeed: { players: { [`p-d-${SAM}`]: 'x' } } }, undefined)).toThrow(/Discord id/);
    expect(() => assertNoDiscordIds({ liveFeed: { handGiven: { marks: { [`p-d-${SAM}`]: {} }, immune: [], manualEliminated: [] } } }, undefined)).toThrow(
      /Discord id/,
    );
    expect(() => assertNoDiscordIds({ competitors: [{ key: 'p-h-abc' }] }, noIds)).not.toThrow();
  });

  it('leaves names, titles and notes alone: a nickname can say anything', () => {
    expect(() =>
      assertNoDiscordIds(
        {
          title: 'p-d-1',
          competitors: [{ key: 'p-pat', name: 'p-d-1' }],
          rounds: [{ summary: 'p-d-1 leads', rows: [{ name: 'p-d-1', players: ['p-d-1'], playerIds: ['p-pat'] }] }],
        },
        noIds,
      ),
    ).not.toThrow();
  });

  it("isn't stopped by a nickname that looks like a bot id", async () => {
    const teams: HostTeam[] = [{ id: 't', memberIds: ['p-pat'] }];
    const r: HostRound = {
      ...round(1),
      manualEliminations: undefined,
      outcome: { rows: [row(['p-pat'], ['p-d-1'], 500, 1)], eliminated: [], summary: 'p-d-1 leads' },
      snapshot: { ...snap(), teams, threadMessages: [] },
    };
    const publicIds = await bakePublicIds([{ id: 'p-pat', username: 'pat' }], [r], teams, { mode: 'standard' }, mintBoardSalt());
    const snapshot = buildSnapshot({
      title: 'x',
      rounds: [r],
      format: { mode: 'standard' },
      teams,
      nameOf: () => 'p-d-1',
      scorer: 'closest',
      lowerWins: false,
      status: 'live',
      includeImages: false,
      generatedAt: 1,
      publicIds,
    });
    expect(snapshot.rounds[0].rows[0].name).toBe('p-d-1');
  });

  it('masks a numeric username inside a team label or a summary, as the check no longer reads those', async () => {
    const numeric = '100000000000000006';
    const players: HostPlayer[] = [
      { id: 'p-num', username: numeric },
      { id: 'p-pat', username: 'pat', nickname: 'Pat' },
    ];
    const teams: HostTeam[] = [{ id: 't', memberIds: ['p-num', 'p-pat'] }];
    const r: HostRound = {
      ...round(1),
      manualEliminations: undefined,
      outcome: { rows: [row(['p-num', 'p-pat'], [numeric, 'Pat'], 500, 1, { name: `${numeric} + Pat` })], eliminated: [], summary: `${numeric} + Pat took it` },
      snapshot: { ...snap(), teams, threadMessages: [] },
    };
    const publicIds = await bakePublicIds(players, [r], teams, { mode: 'standard' }, mintBoardSalt());
    const snapshot = buildSnapshot({
      title: 'x',
      rounds: [r],
      format: { mode: 'standard' },
      teams,
      nameOf: (id) => (id === 'p-pat' ? 'Pat' : numeric),
      scorer: 'closest',
      lowerWins: false,
      status: 'live',
      includeImages: false,
      generatedAt: 1,
      publicIds,
    });
    expect(JSON.stringify(snapshot)).not.toContain(numeric);
    expect(snapshot.rounds[0].rows[0].name).toBe('A player + Pat');
  });

  it("masks a nickname that's only a long number, in a summary too, even when it's nobody's account", async () => {
    const nickname = '100000000000000001';
    const players: HostPlayer[] = [{ id: 'p-b-x', username: 'priya', nickname: nickname, discordUserId: '100000000000000007' }];
    const teams: HostTeam[] = [{ id: 't', memberIds: ['p-b-x'] }];
    const r: HostRound = {
      ...round(1),
      manualEliminations: undefined,
      outcome: { rows: [row(['p-b-x'], [nickname], 500, 1, { name: nickname })], eliminated: [], summary: `🛡️ Immune: ${nickname}.` },
      snapshot: { ...snap(), teams, threadMessages: [] },
    };
    const publicIds = await bakePublicIds(players, [r], teams, { mode: 'standard' }, mintBoardSalt());
    const snapshot = buildSnapshot({
      title: 'x',
      rounds: [r],
      format: { mode: 'standard' },
      teams,
      nameOf: () => nickname,
      scorer: 'closest',
      lowerWins: false,
      status: 'live',
      includeImages: false,
      generatedAt: 1,
      publicIds,
    });
    expect(JSON.stringify(snapshot)).not.toContain(nickname);
    expect(snapshot.rounds[0].rows[0].name).toBe('A player');
    expect(snapshot.rounds[0].summary).toBe('🛡️ Immune: A player.');
  });

  it('never lets a forgotten remap through', () => {
    const rounds = [round(1)];
    expect(() =>
      buildSnapshot({
        title: 'x',
        rounds,
        format: FORMAT,
        teams: TEAMS,
        nameOf,
        scorer: 'closest',
        lowerWins: false,
        status: 'live',
        includeImages: false,
        generatedAt: 1,
      }),
    ).toThrow(/Discord id/);
  });
});
