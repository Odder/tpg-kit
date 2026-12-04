import { describe, it, expect } from 'vitest';
import { foldLiveRound, isDistanceOnly } from './live';
import { buildSnapshot, isTargetOnly, rowKey, snapshotToKML, type LeaderboardSnapshot, type SnapshotRow } from './snapshot';
import type { LiveBoardInfo, LiveFeed, LivePost, LiveTarget } from './live-feed';
import { computeRoundOutcome, competitorKey, type Standings } from '@tpg-kit/scoring';
import { getDestination, getMidpoint } from '@tpg-kit/geo';
import { DEFAULT_FORMULA } from '@tpg-kit/scoring';
import { fieldStandings, gauntletLive, survivalLabel, survivalOf } from './survival';
import type { Coordinate } from '@tpg-kit/geo';
import type { CompetitionFormat, HostRound, HostTeam, ManualElimination, RoundSnapshot, ScoreTerm, ScoringSettings } from '@tpg-kit/scoring';
import type { ParsedThreadMessage } from '@tpg-kit/import';

// ─── A real competition, scored by the host engine ───────────

const ROME: Coordinate = { lat: 41.9028, lng: 12.4964 };
const PARIS: Coordinate = { lat: 48.8566, lng: 2.3522 };
const OSLO: Coordinate = { lat: 59.9139, lng: 10.7522 };

const LANDMARK: ScoreTerm = { id: 'lm', kind: 'review', enabled: true, control: 'mark', op: 'add', amount: 500, label: 'Landmark bonus' };

const SCORING: ScoringSettings = {
  scorer: 'closest',
  dedupe: 'last',
  formula: { terms: [...DEFAULT_FORMULA.terms, LANDMARK] },
  ties: { mode: 'standard', tolerance: 0, unit: 'km' },
  teamMode: 'individual',
};

// Ids are not names, so a mix-up between the two shows.
const NAMES: Record<string, string> = {
  ana: 'Ana',
  ben: 'Ben',
  cleo: 'Cleo',
  dev: 'Dev',
  eli: 'Eli',
  fay: 'Fay',
  gus: 'Gus',
  hal: 'Hal',
};
const nameOf = (id: string) => NAMES[id] ?? id;

const roster = (...ids: string[]): HostTeam[] => ids.map((id) => ({ id, memberIds: [id] }));
const ALL = Object.keys(NAMES);

function message(who: string, km: number, bearing: number, target: Coordinate, extra: Partial<ParsedThreadMessage> = {}): ParsedThreadMessage {
  return {
    id: `${who}-${km}`,
    fingerprint: `${who}-${km}`,
    username: NAMES[who],
    timestamp: '',
    body: '',
    imageUrls: [],
    hasImageIndicator: true,
    excluded: false,
    reviewed: true,
    source: 'bot',
    entries: [{ playerId: who, player: NAMES[who], coord: getDestination(target, km, bearing), sourceLine: '', viaMention: false }],
    ...extra,
  };
}

function field(target: Coordinate, spec: [string, number][]): ParsedThreadMessage[] {
  return spec.map(([who, km], i) => message(who, km, 40 + i * 37, target));
}

function snapOf(messages: ParsedThreadMessage[], target: Coordinate, teams: HostTeam[], scoring: ScoringSettings): RoundSnapshot {
  return {
    generation: {} as RoundSnapshot['generation'],
    targets: [{ input: `${target.lat}, ${target.lng}`, lineEndInput: '' }],
    targetMode: 'point',
    circleRadius: 0,
    scoring,
    threadMessages: messages,
    teams,
  };
}

interface RoundSpec {
  messages: ParsedThreadMessage[];
  target: Coordinate;
  manual?: ManualElimination[];
}

/** Each round scored against the ones before it, as the host's tool does. */
function play(format: CompetitionFormat, teams: HostTeam[], specs: RoundSpec[], scoring = SCORING): HostRound[] {
  const out: HostRound[] = [];
  specs.forEach((spec, i) => {
    const snapshot = snapOf(spec.messages, spec.target, teams, scoring);
    const outcome = computeRoundOutcome(snapshot, out, format, teams, nameOf, spec.manual ?? []);
    out.push({ id: `r${i + 1}`, index: i + 1, status: 'locked', snapshot, outcome, ...(spec.manual ? { manualEliminations: spec.manual } : {}) });
  });
  return out;
}

function publish(
  rounds: HostRound[],
  format: CompetitionFormat,
  teams: HostTeam[],
  extra: Partial<Parameters<typeof buildSnapshot>[0]> = {},
): LeaderboardSnapshot {
  return buildSnapshot({
    title: 'Live Cup',
    rounds,
    format,
    teams,
    nameOf,
    scorer: 'closest',
    lowerWins: false,
    status: 'live',
    includeImages: false,
    generatedAt: 1,
    scoring: SCORING,
    ...extra,
  });
}

const info = (teams: HostTeam[], players: Record<string, string> = {}): LiveBoardInfo => ({
  players,
  teams: teams.map((t) => ({ ...(t.name ? { name: t.name } : {}), memberIds: t.memberIds })),
});

const at = (minute: number) => new Date(Date.UTC(2026, 10, 8, 12, minute)).toISOString();

const pointAt = (c: Coordinate): LiveTarget => ({ type: 'point', at: { lat: c.lat, lon: c.lng } });

/** The same submissions, as the Worker would hand them over. */
function postsOf(messages: ParsedThreadMessage[]): LivePost[] {
  return messages.flatMap((m, i) =>
    m.entries.map((e, j) => ({
      id: `${m.id}#${j}`,
      player: e.playerId,
      name: e.player,
      lat: e.coord.lat,
      lon: e.coord.lng,
      at: at(i),
      verified: m.reviewed,
      late: false,
    })),
  );
}

function feedOf(posts: LivePost[], target: Coordinate | LiveTarget, id = 'bot-live'): LiveFeed {
  const targets = ['type' in target ? target : pointAt(target)];
  return { asOf: 1000, round: { id, title: 'Live one', status: 'open', closesAt: null, targets, posts } };
}

const post = (who: string | null, name: string, c: Coordinate, minute: number, extra: Partial<LivePost> = {}): LivePost => ({
  id: `${name}-${minute}-${c.lat}`,
  player: who,
  name,
  lat: c.lat,
  lon: c.lng,
  at: at(minute),
  verified: true,
  late: false,
  ...extra,
});

// What has to match between a fold and a publish.
const rowView = (r: SnapshotRow) => ({
  key: rowKey(r),
  name: r.name,
  players: r.players,
  rank: r.rank,
  points: r.points,
  distanceKm: r.distanceKm,
  coord: r.coord,
  sourceCoords: r.sourceCoords,
  marks: r.marks,
  immune: r.immune,
  scoredAt: r.scoredAt,
});
const standingsView = (s: LeaderboardSnapshot) =>
  (fieldStandings(s) as Standings).rows.map((r) => ({ key: r.key, name: r.name, rank: r.rank, total: r.total, perRound: r.perRound, out: r.eliminatedRound }));
const cutView = (s: LeaderboardSnapshot) => {
  const live = gauntletLive(s, fieldStandings(s)!)!;
  return {
    cutCount: live.cutCount,
    atRisk: [...live.atRisk].sort(),
    notSubmitted: [...live.notSubmitted].sort(),
    provisionalCut: [...live.provisionalCut].sort(),
    manualOut: [...live.manualOut].sort(),
  };
};

function expectSameLiveBoard(folded: LeaderboardSnapshot, published: LeaderboardSnapshot) {
  const a = folded.rounds[folded.rounds.length - 1];
  const b = published.rounds[published.rounds.length - 1];
  expect(a.index).toBe(b.index);
  expect(a.live).toBe(true);
  expect(a.rows.map(rowView)).toEqual(b.rows.map(rowView));
  expect(a.targets).toEqual(b.targets);
  expect(a.summary).toBe(b.summary);
  expect(standingsView(folded)).toEqual(standingsView(published));
  expect(folded.standings).toEqual(published.standings);
}

/** One competition: with the round in play baked, and with it held back for the feed. */
function boards(format: CompetitionFormat, teams: HostTeam[], specs: RoundSpec[], liveSpec: RoundSpec, scoring = SCORING) {
  const all = play(format, teams, [...specs, liveSpec], scoring);
  const locked = all.slice(0, -1);
  const inPlay: HostRound = { ...all[all.length - 1], botRoundId: 'bot-live' };
  const with_ = publish([...locked, inPlay], format, teams, { liveRoundIndex: inPlay.index, scoring });
  const without = publish(locked, format, teams, { scoring, inPlay, heldRound: inPlay, liveFeed: true });
  return { with_, without, feed: feedOf(postsOf(liveSpec.messages), liveSpec.target) };
}

// ─── Fold = publish ──────────────────────────────────────────

const R1: [string, number][] = [
  ['ana', 10],
  ['ben', 40],
  ['cleo', 90],
  ['dev', 200],
  ['eli', 500],
  ['fay', 900],
  ['gus', 1500],
  ['hal', 3000],
];
const R2: [string, number][] = [
  ['ben', 15],
  ['ana', 60],
  ['dev', 80],
  ['cleo', 300],
  ['eli', 700],
  ['fay', 1100],
];

describe('folding the posts over the board matches what the host would publish', () => {
  it('a gauntlet: rows, standings, provisional cut, with people still to submit', () => {
    const format: CompetitionFormat = { mode: 'gauntlet', eliminateMode: 'count', eliminateCount: 2, basis: 'round' };
    const teams = roster(...ALL);
    const { with_, without, feed } = boards(
      format,
      teams,
      [
        { messages: field(ROME, R1), target: ROME },
        { messages: field(PARIS, R2), target: PARIS },
      ],
      {
        messages: field(OSLO, [
          ['cleo', 20],
          ['ana', 300],
          ['ben', 2000],
        ]),
        target: OSLO,
      },
    );

    const folded = foldLiveRound(without, feed);
    expectSameLiveBoard(folded, with_);
    expect(cutView(folded)).toEqual(cutView(with_));
    // The cut really is in play: two out of the four still standing, a no-show first.
    expect(cutView(folded).cutCount).toBe(2);
    expect(cutView(folded).notSubmitted).toEqual(['dev']);
  });

  it('a gauntlet on a rolling average, which reads the prior rounds', () => {
    const format: CompetitionFormat = { mode: 'gauntlet', eliminateMode: 'count', eliminateCount: 1, basis: 'rollingAvg', window: 2 };
    const teams = roster(...ALL);
    const { with_, without, feed } = boards(
      format,
      teams,
      [
        { messages: field(ROME, R1), target: ROME },
        { messages: field(PARIS, [...R2, ['gus', 2000]]), target: PARIS },
      ],
      {
        messages: field(OSLO, [
          ['eli', 5],
          ['ben', 900],
          ['ana', 4000],
          ['cleo', 6000],
          ['fay', 50],
          ['dev', 80],
        ]),
        target: OSLO,
      },
    );

    const folded = foldLiveRound(without, feed);
    expectSameLiveBoard(folded, with_);
    expect(cutView(folded)).toEqual(cutView(with_));
  });

  it('a standard competition, ties and all', () => {
    const format: CompetitionFormat = { mode: 'standard' };
    const teams = roster(...ALL);
    const { with_, without, feed } = boards(
      format,
      teams,
      [
        { messages: field(ROME, R1), target: ROME },
        { messages: field(PARIS, R2), target: PARIS },
      ],
      { messages: [message('ana', 30, 80, OSLO), message('ben', 30, 80, OSLO), message('cleo', 2500, 10, OSLO)], target: OSLO },
    );

    const folded = foldLiveRound(without, feed);
    expectSameLiveBoard(folded, with_);
    const [a, b] = folded.rounds[folded.rounds.length - 1].rows;
    expect(a.rank).toBe(b.rank); // the tie really is in the fixture
  });

  it('golf scoring: lowest total leads, and a no-show is the worst result', () => {
    const scoring: ScoringSettings = { ...SCORING, lowerWins: true, formula: { terms: [{ id: 'm', kind: 'meters', enabled: true }] } };
    const format: CompetitionFormat = { mode: 'gauntlet', eliminateMode: 'count', eliminateCount: 1, basis: 'round' };
    const teams = roster('ana', 'ben', 'cleo');
    const { with_, without, feed } = boards(
      format,
      teams,
      [
        {
          messages: field(ROME, [
            ['ana', 10],
            ['ben', 40],
            ['cleo', 90],
          ]),
          target: ROME,
        },
      ],
      { messages: field(OSLO, [['ben', 20]]), target: OSLO },
      scoring,
    );
    const folded = foldLiveRound(without, feed);
    expectSameLiveBoard(folded, with_);
    expect(cutView(folded)).toEqual(cutView(with_));
  });

  it('a percent cut is sized against the active field, not the submissions so far', () => {
    const format: CompetitionFormat = { mode: 'gauntlet', eliminateMode: 'percent', eliminatePercent: 25, basis: 'round' };
    const teams = roster(...ALL);
    const { with_, without, feed } = boards(format, teams, [{ messages: field(ROME, R1), target: ROME }], {
      messages: field(PARIS, [
        ['ana', 5],
        ['ben', 900],
      ]),
      target: PARIS,
    });

    const folded = foldLiveRound(without, feed);
    expectSameLiveBoard(folded, with_);
    // 6 still standing → ceil(25%) = 2, though only 2 have submitted.
    expect(cutView(folded).cutCount).toBe(2);
  });

  it('roster teams: every member counts ("all"), team name and key from the roster', () => {
    const teams: HostTeam[] = [
      { id: 't1', name: 'Reds', memberIds: ['ana', 'ben'] },
      { id: 't2', memberIds: ['cleo', 'dev'] },
      { id: 't3', name: 'Blues', memberIds: ['eli', 'fay'] },
    ];
    const scoring: ScoringSettings = { ...SCORING, teamMode: 'all' };
    const format: CompetitionFormat = { mode: 'gauntlet', eliminateMode: 'count', eliminateCount: 1, basis: 'round' };
    const { with_, without, feed } = boards(
      format,
      teams,
      [
        {
          messages: field(ROME, [
            ['ana', 10],
            ['ben', 20],
            ['cleo', 30],
            ['dev', 40],
            ['eli', 900],
            ['fay', 800],
          ]),
          target: ROME,
        },
      ],
      {
        messages: field(PARIS, [
          ['ana', 10],
          ['ben', 30],
          ['cleo', 2000],
          ['dev', 70],
        ]),
        target: PARIS,
      },
      scoring,
    );

    const folded = foldLiveRound(without, feed);
    expectSameLiveBoard(folded, with_);
    const round = folded.rounds[folded.rounds.length - 1];
    expect(round.rows.map((r) => r.name)).toEqual(['Reds', 'Cleo + Dev']);
    expect(rowKey(round.rows[0])).toBe(competitorKey(['ana', 'ben']));
  });

  it('roster teams: the best member represents the team ("any")', () => {
    const teams: HostTeam[] = [
      { id: 't1', name: 'Reds', memberIds: ['ana', 'ben'] },
      { id: 't2', name: 'Blues', memberIds: ['cleo', 'dev'] },
    ];
    const scoring: ScoringSettings = { ...SCORING, teamMode: 'any' };
    const format: CompetitionFormat = { mode: 'standard' };
    const { with_, without, feed } = boards(
      format,
      teams,
      [
        {
          messages: field(ROME, [
            ['ana', 10],
            ['cleo', 30],
          ]),
          target: ROME,
        },
      ],
      {
        messages: field(PARIS, [
          ['ben', 2000],
          ['ana', 100],
          ['dev', 400],
        ]),
        target: PARIS,
      },
      scoring,
    );
    expectSameLiveBoard(foldLiveRound(without, feed), with_);
  });

  it('a midpoint with no roster: one post, a pair', () => {
    const scoring: ScoringSettings = { ...SCORING, scorer: 'midpoint' };
    const format: CompetitionFormat = { mode: 'standard' };
    const a = getDestination(ROME, 200, 90);
    const b = getDestination(ROME, 300, 270);
    const pair = (id: string, coords: [Coordinate, Coordinate], who: [string, string]): ParsedThreadMessage => ({
      id,
      fingerprint: id,
      username: NAMES[who[0]],
      timestamp: '',
      body: '',
      imageUrls: [],
      hasImageIndicator: true,
      excluded: false,
      reviewed: true,
      source: 'bot',
      entries: [
        { playerId: who[0], player: NAMES[who[0]], coord: coords[0], sourceLine: '', viaMention: false },
        { playerId: who[1], player: NAMES[who[1]], coord: coords[1], sourceLine: '', viaMention: true },
      ],
    });
    const { with_, without, feed } = boards(format, [], [], { messages: [pair('p1', [a, b], ['ana', 'ben'])], target: ROME }, scoring);
    const folded = foldLiveRound(without, feed);
    expectSameLiveBoard(folded, with_);
    const [row] = folded.rounds[0].rows;
    expect(rowKey(row)).toBe(competitorKey(['ana', 'ben']));
    expect(row.coord.lat).toBeCloseTo(getMidpoint(a, b).lat, 9);
  });
});

// ─── When there's nothing to fold ────────────────────────────

describe('the board stays exactly as published', () => {
  const format: CompetitionFormat = { mode: 'standard' };
  const teams = roster('ana', 'ben');
  const locked = play(format, teams, [
    {
      messages: field(ROME, [
        ['ana', 10],
        ['ben', 40],
      ]),
      target: ROME,
    },
  ]);
  const plain = publish(locked, format, teams);
  const live = { ...plain, liveFeed: info(teams) };
  const feed = feedOf([post('ana', 'Ana', PARIS, 1)], PARIS);

  it('with no liveFeed on the board', () => expect(foldLiveRound(plain, feed)).toBe(plain));
  it('with no feed', () => expect(foldLiveRound(live, null)).toBe(live));
  it('with no round in the feed', () => expect(foldLiveRound(live, { asOf: 1, round: null })).toBe(live));
  it('on a final board', () => {
    const final = { ...live, status: 'final' as const };
    expect(foldLiveRound(final, feed)).toBe(final);
  });
  it('when the bot is paused', () => expect(foldLiveRound(live, { ...feed, paused: 'bot' })).toBe(live));
  it('when the host has already scored that round', () => {
    const scored = { ...live, rounds: [{ ...live.rounds[0], botRoundId: 'bot-live' }] };
    expect(foldLiveRound(scored, feed)).toBe(scored);
  });
});

// ─── Which round it lands on ─────────────────────────────────

describe('the round itself', () => {
  const format: CompetitionFormat = { mode: 'standard' };
  const teams = roster('ana', 'ben');
  const board = () => ({
    ...publish(
      play(format, teams, [
        {
          messages: field(ROME, [
            ['ana', 10],
            ['ben', 40],
          ]),
          target: ROME,
        },
      ]),
      format,
      teams,
    ),
    liveFeed: info(teams),
  });

  it("appends a new round with the bot's title and targets", () => {
    const line: LiveTarget = {
      type: 'line',
      path: [
        { lat: 50, lon: 7 },
        { lat: 47, lon: 8 },
      ],
    };
    const folded = foldLiveRound(board(), feedOf([post('ana', 'Ana', PARIS, 1)], line, 'r9'));
    expect(folded.rounds).toHaveLength(2);
    const round = folded.rounds[1];
    expect(round).toMatchObject({ index: 2, name: 'Live one', live: true, botRoundId: 'r9', targetMode: 'line' });
    expect(round.targets).toEqual([{ coord: { lat: 50, lng: 7 }, lineEnd: { lat: 47, lng: 8 } }]);
    expect(round.rows).toHaveLength(1);
  });

  it('reads a circle, and scores against the ring', () => {
    const circle: LiveTarget = { type: 'point', at: { lat: ROME.lat, lon: ROME.lng }, ext: { shape: 'circle', radiusKm: 100 } };
    const folded = foldLiveRound(board(), feedOf([post('ana', 'Ana', getDestination(ROME, 100, 30), 1)], circle));
    const round = folded.rounds[1];
    expect(round.targetMode).toBe('circle');
    expect(round.targets[0].radius).toBe(100);
    expect(round.rows[0].distanceKm).toBeCloseTo(0, 3);
  });

  it("continues the season's own numbering", () => {
    const b = board();
    const folded = foldLiveRound({ ...b, rounds: [{ ...b.rounds[0], index: 326 }] }, feedOf([], PARIS));
    expect(folded.rounds[1].index).toBe(327);
  });

  it('a round with no submissions yet is still the round in play', () => {
    const folded = foldLiveRound(board(), feedOf([], PARIS));
    expect(folded.rounds[1]).toMatchObject({ live: true, rows: [] });
  });

  it('leaves the published board object alone', () => {
    const b = board();
    const before = JSON.stringify(b);
    foldLiveRound(b, feedOf([post('ana', 'Ana', PARIS, 1)], PARIS));
    expect(JSON.stringify(b)).toBe(before);
  });
});

// ─── A baked live round, replaced ────────────────────────────

describe('a round running on the bot, with the live round on', () => {
  const format: CompetitionFormat = { mode: 'gauntlet', eliminateMode: 'count', eliminateCount: 1, basis: 'round' };
  const teams = roster('ana', 'ben', 'cleo', 'dev', 'eli');
  const spot = getDestination(OSLO, 12, 200);

  function host(ruling = false, extra: Partial<Parameters<typeof buildSnapshot>[0]> = {}) {
    const messages: ParsedThreadMessage[] = [
      message('ana', 900, 10, OSLO, { bonuses: { lm: 1 } }),
      message('ben', 30, 80, OSLO),
      message('cleo', 5000, 120, OSLO, { immune: true }),
      message('dev', 3000, 250, OSLO),
    ];
    if (ruling) messages[3].entries[0].scoreAs = { kind: 'spot', coord: spot, note: 'Clear from the photo' };
    const all = play(format, teams, [
      {
        messages: field(ROME, [
          ['ana', 10],
          ['ben', 40],
          ['cleo', 90],
          ['dev', 200],
          ['eli', 500],
        ]),
        target: ROME,
      },
      { messages, target: OSLO, manual: [{ key: 'ben', reason: 'Rule breach' }] },
    ]);
    const inPlay: HostRound = { ...all[1], botRoundId: 'bot-live' };
    const baked = publish([all[0], inPlay], format, teams, { liveRoundIndex: 2 });
    const scoredOnly = publish([all[0]], format, teams);
    const held = publish([all[0]], format, teams, { inPlay, heldRound: inPlay, liveFeed: true, ...extra });
    // Nothing the host did by hand is in the feed.
    const bare = messages.map((m) => ({ ...m, bonuses: undefined, immune: undefined, entries: m.entries.map((e) => ({ ...e, scoreAs: undefined })) }));
    return { baked, scoredOnly, held, messages, posts: postsOf(bare) };
  }

  it('is on the board as its target alone: no rows, and standings from scored rounds only', () => {
    const { held, scoredOnly, messages } = host(true);
    expect(held.rounds).toHaveLength(2);
    expect(held.rounds[1]).toEqual({ index: 2, summary: '', targetMode: 'point', targets: [{ coord: OSLO }], rows: [], live: true, botRoundId: 'bot-live' });
    expect(held.standings).toEqual(scoredOnly.standings);
    expect(held.stats).toEqual(scoredOnly.stats);
    expect(held.competitors).toEqual(scoredOnly.competitors);
    expect(held.rounds[0]).toEqual(scoredOnly.rounds[0]);
    const stored = JSON.stringify(held);
    for (const m of messages) for (const e of m.entries) expect(stored).not.toContain(String(e.coord.lat));
    expect(stored).not.toContain(String(spot.lat));
  });

  it('canary: the stored board and its KML have the target, and no player of the round or their spot', () => {
    // Hal has only ever posted in this round, and isn't on the roster.
    const messages = [message('hal', 777, 33, OSLO), message('ana', 900, 10, OSLO, { bonuses: { lm: 1 } })];
    const all = play(format, teams, [
      {
        messages: field(ROME, [
          ['ana', 10],
          ['ben', 40],
          ['cleo', 90],
          ['dev', 200],
          ['eli', 500],
        ]),
        target: ROME,
      },
      { messages, target: OSLO },
    ]);
    const inPlay: HostRound = { ...all[1], botRoundId: 'bot-live' };
    const board = publish([all[0]], format, teams, {
      inPlay,
      heldRound: inPlay,
      liveFeed: true,
      locateTarget: (c) => (c.lat === OSLO.lat ? 'Norway' : undefined),
    });
    const stored = JSON.stringify(board);
    const kml = snapshotToKML(board);

    expect(stored).toContain('Norway');
    expect(stored).toContain(String(OSLO.lat));
    expect(kml).toContain('Round 2');
    expect(kml).toContain(String(OSLO.lat));
    for (const text of [stored, kml]) {
      expect(text).not.toContain('Hal');
      for (const m of messages) {
        for (const e of m.entries) {
          expect(text).not.toContain(String(e.coord.lat));
          expect(text).not.toContain(String(e.coord.lng));
        }
      }
    }
    expect(board.rounds[1].rows).toEqual([]);
    expect(board.rounds[1].summary).toBe('');
    expect(board.rounds[1].manualEliminated).toBeUndefined();
  });

  it('with no feed to read, the target shows and nobody is cut, safe or missing', () => {
    const { held } = host();
    for (const feed of [null, { asOf: 1, round: null, paused: 'bot' as const }]) {
      const board = foldLiveRound(held, feed);
      expect(board).toBe(held);
      expect(isTargetOnly(board.rounds[1])).toBe(true);
      expect(board.rounds[1].targets[0].coord).toEqual(OSLO);
      const st = fieldStandings(board) as Standings;
      const live = gauntletLive(board, st);
      expect(live).toBeNull();
      expect(st.rows.some((r) => r.eliminatedRound === 2)).toBe(false);
      // Round 1's cut still stands. Everyone else just reads as in.
      expect(st.rows.filter((r) => r.eliminatedRound).map((r) => survivalLabel(board, survivalOf(r, live)))).toEqual(['out']);
      expect(new Set(st.rows.filter((r) => !r.eliminatedRound).map((r) => survivalLabel(board, survivalOf(r, live))))).toEqual(new Set(['in']));
    }
  });

  it('is replaced by the feed, keeping its place name', () => {
    const { held, posts } = host(false, { locateTarget: (c) => (c.lat === OSLO.lat ? 'Norway' : undefined) });
    expect(held.rounds[1].targets[0].location).toBe('Norway');
    const folded = foldLiveRound(held, feedOf(posts, OSLO));
    expect(folded.rounds).toHaveLength(2);
    expect(folded.rounds[1].targets[0].location).toBe('Norway');
    expect(folded.rounds[1].rows.length).toBeGreaterThan(0);
    expect(isTargetOnly(folded.rounds[1])).toBe(false);
  });

  it('with the feed saying nobody has posted yet, that is known: it is no longer target-only', () => {
    const folded = foldLiveRound(host().held, feedOf([], OSLO));
    expect(isTargetOnly(folded.rounds[1])).toBe(false);
    const live = gauntletLive(folded, fieldStandings(folded) as Standings);
    // Everyone still standing: not Eli (out in round 1) or Ben (knocked out by hand).
    expect(live?.notSubmitted).toEqual(new Set(['ana', 'cleo', 'dev']));
  });

  it('steps aside for the round the feed brings, when it has no rows and is out of date', () => {
    const { held, posts } = host();
    const folded = foldLiveRound(held, feedOf(posts, OSLO, 'bot-next'));
    expect(folded).not.toBe(held);
    // The round after it, so its number isn't reused.
    expect(folded.rounds.map((r) => r.index)).toEqual([1, 3]);
    expect(folded.rounds[1].botRoundId).toBe('bot-next');
    expect(folded.rounds[1].rows.length).toBeGreaterThan(0);
  });

  it('is not baked while it has not started, though its posts stay held back all the same', () => {
    const { scoredOnly } = host();
    const all = play(format, teams, [
      {
        messages: field(ROME, [
          ['ana', 10],
          ['ben', 40],
          ['cleo', 90],
          ['dev', 200],
          ['eli', 500],
        ]),
        target: ROME,
      },
      { messages: [message('ana', 900, 10, OSLO)], target: OSLO },
    ]);
    const board = publish([all[0]], format, teams, { inPlay: { ...all[1], botRoundId: 'bot-live' }, liveFeed: true });
    expect(board.rounds).toHaveLength(1);
    expect(board.standings).toEqual(scoredOnly.standings);
    expect(JSON.stringify(board)).not.toContain(String(OSLO.lat));
  });

  it('bakes only what the host gave by hand', () => {
    expect(host().held.liveFeed?.handGiven).toEqual({
      botRoundId: 'bot-live',
      index: 2,
      marks: { ana: { lm: 1 } },
      immune: ['cleo'],
      manualEliminated: ['ben'],
    });
  });

  it('with the posts as a feed, reads like a board with the round baked', () => {
    const { baked, held, posts } = host();
    const folded = foldLiveRound(held, feedOf(posts, OSLO));
    // The reason for a manual exit stays with the host, so the summary may read differently.
    expectSameLiveBoard(folded, { ...baked, rounds: [baked.rounds[0], { ...baked.rounds[1], summary: folded.rounds[1].summary }] });
    expect(cutView(folded)).toEqual(cutView(baked));
    const round = folded.rounds[1];
    expect(round.rows.find((r) => r.name === 'Ana')!.marks).toEqual({ lm: 1 });
    expect(round.rows.find((r) => r.name === 'Cleo')!.immune).toBe(true);
    expect(round.manualEliminated).toEqual(['ben']);
    expect(round.botRoundId).toBe('bot-live');
  });

  it('leaves a "score as" ruling out until the round is scored: it is a spot on the map', () => {
    const { held, posts } = host(true);
    expect(foldLiveRound(held, feedOf(posts, OSLO)).rounds[1].rows.find((r) => r.name === 'Dev')!.scoredAt).toBeUndefined();
  });

  it('gives none of it to another round the feed brings', () => {
    const { held, posts } = host();
    const round = foldLiveRound(held, feedOf(posts, OSLO, 'bot-next')).rounds[1];
    expect(round.manualEliminated).toBeUndefined();
    expect(round.rows.find((r) => r.name === 'Ana')!.marks).toBeUndefined();
    expect(round.rows.find((r) => r.name === 'Cleo')!.immune).toBeUndefined();
  });

  it('keeps the number the season gave it, with nothing scored yet', () => {
    const [round] = play(format, teams, [{ messages: field(ROME, [['ana', 10]]), target: ROME }]);
    const board = publish([], format, teams, { inPlay: { ...round, index: 326, botRoundId: 'bot-live' }, liveFeed: true });
    expect(foldLiveRound(board, feedOf([post('ana', 'Ana', ROME, 1)], ROME)).rounds[0].index).toBe(326);
  });

  it('still reads the roster as teams, with nothing scored yet', () => {
    const pairs: HostTeam[] = [
      { id: 't1', name: 'Reds', memberIds: ['ana', 'ben'] },
      { id: 't2', memberIds: ['cleo', 'dev'] },
    ];
    const scoring: ScoringSettings = { ...SCORING, teamMode: 'all' };
    const [round] = play(
      { mode: 'standard' },
      pairs,
      [
        {
          messages: field(ROME, [
            ['ana', 10],
            ['ben', 20],
          ]),
          target: ROME,
        },
      ],
      scoring,
    );
    const board = publish([], { mode: 'standard' }, pairs, { scoring, inPlay: { ...round, botRoundId: 'bot-live' }, liveFeed: true });
    expect((board.standings as Standings).rows.map((r) => r.name).sort()).toEqual(['Cleo + Dev', 'Reds']);
    expect((board.standings as Standings).roundCount).toBe(0);
  });
});

describe('a live round already baked on the board', () => {
  const format: CompetitionFormat = { mode: 'gauntlet', eliminateMode: 'count', eliminateCount: 1, basis: 'round' };
  const teams = roster('ana', 'ben', 'cleo', 'dev', 'eli');

  function host() {
    const messages: ParsedThreadMessage[] = [
      message('ana', 900, 10, OSLO, { bonuses: { lm: 1 } }),
      message('ben', 30, 80, OSLO),
      message('cleo', 5000, 120, OSLO, { immune: true }),
    ];
    const all = play(format, teams, [
      {
        messages: field(ROME, [
          ['ana', 10],
          ['ben', 40],
          ['cleo', 90],
          ['dev', 200],
          ['eli', 500],
        ]),
        target: ROME,
      },
      { messages, target: OSLO },
    ]);
    const published = publish(all, format, teams, { liveRoundIndex: 2 });
    published.rounds[1].botRoundId = 'bot-live';
    published.liveFeed = info(teams);
    const bare = messages.map((m) => ({ ...m, bonuses: undefined, immune: undefined }));
    return { published, posts: postsOf(bare) };
  }

  it('stays as published when the bot has moved on without it: its cuts are not final', () => {
    const { published, posts } = host();
    const moved = foldLiveRound(published, feedOf(posts, OSLO, 'bot-next'));
    expect(moved).toBe(published);
    expect(moved.rounds[1].live).toBe(true);
  });

  it('is replaced by the feed, and hands over nothing from its rows', () => {
    const { published, posts } = host();
    const folded = foldLiveRound(published, feedOf(posts, OSLO));
    expect(folded.rounds).toHaveLength(2);
    const round = folded.rounds[1];
    expect(round.botRoundId).toBe('bot-live');
    expect(round.rows.find((r) => r.name === 'Ana')!.marks).toBeUndefined();
    expect(round.rows.find((r) => r.name === 'Cleo')!.immune).toBeUndefined();
  });

  it('takes targets from the board when the feed has none, and keeps their labels', () => {
    const { published, posts } = host();
    published.rounds[1].targets[0].location = 'Oslo';
    const round = foldLiveRound(published, feedOf(posts, OSLO)).rounds[1];
    expect(round.targets[0].location).toBe('Oslo');
    const f = feedOf(posts, OSLO);
    f.round!.targets = [];
    expect(foldLiveRound(published, f).rounds[1].targets[0].coord).toEqual(published.rounds[1].targets[0].coord);
  });
});

// ─── Who a post is for, and which one counts ─────────────────

describe('posts', () => {
  const format: CompetitionFormat = { mode: 'standard' };
  const teams = roster('ana', 'ben');
  const board = (extra: Partial<LiveBoardInfo> = {}) => ({
    ...publish(
      play(format, teams, [
        {
          messages: field(ROME, [
            ['ana', 10],
            ['ben', 40],
          ]),
          target: ROME,
        },
      ]),
      format,
      teams,
    ),
    liveFeed: { ...info(teams), ...extra },
  });
  const near = (km: number) => getDestination(PARIS, km, 45);
  const live = (posts: LivePost[], b = board()) => foldLiveRound(b, feedOf(posts, PARIS));
  const liveRows = (posts: LivePost[], b = board()) => {
    const s = live(posts, b);
    return s.rounds[s.rounds.length - 1].rows;
  };

  it("maps a keyed id to this board's player", () => {
    const rows = liveRows([post('p-h-abc', 'Ana on Discord', near(5), 1)], board({ players: { 'p-h-abc': 'ana' } }));
    expect(rowKey(rows[0])).toBe('ana');
    expect(rows[0].name).toBe('Ana');
  });

  it('carries a keyed post over to the one player of that name still under an older id', () => {
    const rows = liveRows([post('p-h-new', 'Ana', near(5), 1)]);
    expect(rows).toHaveLength(1);
    expect(rowKey(rows[0])).toBe('ana');
  });

  it("doesn't merge a keyed post into someone who's already keyed: that's a namesake", () => {
    const keyed = JSON.parse(JSON.stringify(board()).split('"ana"').join('"p-h-ana"'));
    expect(rowKey(liveRows([post('p-h-new', 'Ana', near(5), 1)], keyed)[0])).toBe('p-h-new');
  });

  it("doesn't guess between two players of that name", () => {
    const two = roster('ana', 'ben');
    const named = publish(
      play(format, two, [
        {
          messages: field(ROME, [
            ['ana', 10],
            ['ben', 40],
          ]),
          target: ROME,
        },
      ]),
      format,
      two,
    );
    const same = JSON.parse(JSON.stringify(named).split('"Ben"').join('"Ana"'));
    const rows = liveRows([post('p-h-new', 'Ana', near(5), 1)], { ...same, liveFeed: info(two) });
    expect(rowKey(rows[0])).toBe('p-h-new');
  });

  it("matches a typed name case-insensitively against the board's competitors", () => {
    const rows = liveRows([post(null, 'ANA', near(5), 1)]);
    expect(rowKey(rows[0])).toBe('ana');
    expect(rows[0].name).toBe('Ana');
  });

  it('treats an unknown typed name as a new competitor, with a colour of their own', () => {
    const b = board();
    const folded = live([post(null, 'Zed Newby', near(5), 1), post(null, 'zed newby', near(9), 2)], b);
    const rows = folded.rounds[1].rows;
    expect(rows).toHaveLength(1);
    expect(rows[0].name).toBe('Zed Newby');
    const c = folded.competitors.find((x) => x.key === rowKey(rows[0]))!;
    expect(c.name).toBe('Zed Newby');
    expect(new Set(folded.competitors.map((x) => x.color)).size).toBe(folded.competitors.length);
    // Everyone already on the board keeps their colour.
    expect(folded.competitors.slice(0, b.competitors.length)).toEqual(b.competitors);
  });

  it("reads a post order from `at`, not from the feed's order: the latest post counts", () => {
    const rows = liveRows([post('ana', 'Ana', near(900), 9), post('ana', 'Ana', near(5), 1)]);
    expect(rows[0].distanceKm).toBeCloseTo(900, 3);
  });

  it("honours the host's dedupe rule", () => {
    const b = board();
    b.scoring = { ...b.scoring!, current: { ...b.scoring!.current, dedupe: 'first' } };
    const rows = liveRows([post('ana', 'Ana', near(900), 9), post('ana', 'Ana', near(5), 1)], b);
    expect(rows[0].distanceKm).toBeCloseTo(5, 3);
  });

  it('keeps several coordinates in one post together, as the host does', () => {
    const rows = liveRows([post('ana', 'Ana', near(900), 3), post('ana', 'Ana', near(5), 3)]);
    expect(rows[0].distanceKm).toBeCloseTo(5, 3);
  });

  it('counts a late post (the Host tool only flags it)', () => {
    const rows = liveRows([post('ana', 'Ana', near(5), 1, { late: true })]);
    expect(rows).toHaveLength(1);
    expect(rows[0].unverified).toBeUndefined();
  });

  it('marks a row whose counted post is still waiting', () => {
    const rows = liveRows([post('ana', 'Ana', near(5), 1, { verified: false }), post('ben', 'Ben', near(9), 2)]);
    expect(rows.find((r) => r.name === 'Ana')!.unverified).toBe(true);
    expect(rows.find((r) => r.name === 'Ben')!.unverified).toBeUndefined();
  });

  it('does not mark a row for a post its player has since replaced', () => {
    const rows = liveRows([post('ana', 'Ana', near(5), 1, { verified: false }), post('ana', 'Ana', near(9), 2)]);
    expect(rows[0].unverified).toBeUndefined();
  });

  it('is not stopped by a name that looks like a bot id, typed or on the board', () => {
    const typed = live([post(null, 'p-d-100000000000000001', near(5), 1)]);
    expect(typed.rounds[1].rows[0].name).toBe('p-d-100000000000000001');

    const nicknamed = {
      ...publish(
        play(format, teams, [
          {
            messages: field(ROME, [
              ['ana', 10],
              ['ben', 40],
            ]),
            target: ROME,
          },
        ]),
        format,
        teams,
        { nameOf: (id) => (id === 'ana' ? 'p-d-1' : nameOf(id)) },
      ),
      liveFeed: info(teams),
    };
    const folded = foldLiveRound(nicknamed, feedOf([post('ana', 'p-d-1', near(5), 1)], PARIS));
    expect(folded).not.toBe(nicknamed);
    expect(folded.rounds[1].rows[0].name).toBe('p-d-1');
  });

  it("marks a team row when any member's post is waiting", () => {
    const squads: HostTeam[] = [{ id: 't1', name: 'Reds', memberIds: ['ana', 'ben'] }];
    const b = {
      ...publish(
        play(
          format,
          squads,
          [
            {
              messages: field(ROME, [
                ['ana', 10],
                ['ben', 40],
              ]),
              target: ROME,
            },
          ],
          { ...SCORING, teamMode: 'any' },
        ),
        format,
        squads,
        { scoring: { ...SCORING, teamMode: 'any' } },
      ),
      liveFeed: info(squads),
    };
    // Ana's is the closer, so she represents the team; Ben's is the one still waiting.
    const rows = liveRows([post('ana', 'Ana', near(5), 1), post('ben', 'Ben', near(900), 2, { verified: false })], b);
    expect(rows).toHaveLength(1);
    expect(rows[0].unverified).toBe(true);
  });
});

// ─── With the Scoring page hidden ────────────────────────────

describe('a board that keeps its scoring private', () => {
  const format: CompetitionFormat = { mode: 'gauntlet', eliminateMode: 'count', eliminateCount: 1, basis: 'round' };
  const teams = roster('ana', 'ben', 'cleo');
  const board = (extra = {}) => ({
    ...publish(
      play(format, teams, [
        {
          messages: field(ROME, [
            ['ana', 10],
            ['ben', 40],
            ['cleo', 90],
          ]),
          target: ROME,
        },
      ]),
      format,
      teams,
      { hiddenTabs: ['scoring'], ...extra },
    ),
    liveFeed: info(teams),
  });
  const posts = (ana: number, ben: number) => [
    post('ana', 'Ana', getDestination(PARIS, ana, 10), 1),
    post('ben', 'Ben', getDestination(PARIS, ben, 10), 2, { verified: false }),
  ];

  it('orders by distance only: no points, no cuts, standings unchanged', () => {
    const b = board();
    const folded = foldLiveRound(b, feedOf(posts(500, 20), PARIS));
    const round = folded.rounds[1];
    expect(isDistanceOnly(round)).toBe(true);
    expect(round.live).toBe(true);
    expect(round.rows.map((r) => r.name)).toEqual(['Ben', 'Ana']);
    expect(round.rows.every((r) => r.points === 0)).toBe(true);
    expect(round.rows[0].unverified).toBe(true);
    expect(folded.standings).toBe(b.standings);
    expect(gauntletLive(folded, fieldStandings(folded)!)).toBeNull();
    expect(round.summary).toBe('Ben is closest so far.');
    // Nobody can be called safe from a cut the board can't see.
    expect(survivalLabel(folded, 'safe')).toBe('in');
    expect(survivalLabel(b, 'safe')).toBe('safe');
  });

  it('a furthest board is ordered furthest-first', () => {
    const folded = foldLiveRound(board({ scorer: 'furthest' }), feedOf(posts(500, 20), PARIS));
    expect(folded.rounds[1].rows.map((r) => r.name)).toEqual(['Ana', 'Ben']);
    expect(folded.rounds[1].summary).toBe('Ana is furthest so far.');
  });

  it('is given nothing the host did by hand, as it could not use it', () => {
    const messages = [message('ana', 10, 10, PARIS, { bonuses: { lm: 1 }, immune: true })];
    const [first, second] = play(format, teams, [
      {
        messages: field(ROME, [
          ['ana', 10],
          ['ben', 40],
          ['cleo', 90],
        ]),
        target: ROME,
      },
      { messages, target: PARIS, manual: [{ key: 'ben' }] },
    ]);
    const held = publish([first], format, teams, { hiddenTabs: ['scoring'], inPlay: { ...second, botRoundId: 'bot-live' }, liveFeed: true });
    expect(held.liveFeed?.handGiven).toEqual({ botRoundId: 'bot-live', index: 2, marks: {}, immune: [], manualEliminated: [] });
  });

  it('a scored live round is not distance-only', () => {
    const b = {
      ...publish(play({ mode: 'standard' }, teams, [{ messages: field(ROME, [['ana', 10]]), target: ROME }]), { mode: 'standard' }, teams),
      liveFeed: info(teams),
    };
    expect(isDistanceOnly(foldLiveRound(b, feedOf(posts(5, 9), PARIS)).rounds[1])).toBe(false);
  });
});
