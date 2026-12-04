// A new board records the scoring engine that baked it (D48), and a board baked before that
// still reads, replays and folds as it did. `engineDiffers` is what lets a board explain a
// replayed total that differs from the published one; the replay check itself never reads it.
// Each round carries the engine that scored it, its `scoredBy` (D50), and a round without one is
// unknown, never the board's.
import { describe, expect, it } from 'vitest';
import { getDestination } from '@tpg-kit/geo';
import type { ParsedThreadMessage } from '@tpg-kit/import';
import { computeRoundOutcome, DEFAULT_FORMULA, SCORING_ENGINE } from '@tpg-kit/scoring';
import type { CompetitionFormat, HostRound, HostTeam, RoundSnapshot, ScoringSettings } from '@tpg-kit/scoring';
import { roundBreakdowns } from './breakdown';
import * as board from './index';
import { foldLiveRound } from './live';
import type { LiveFeed } from './live-feed';
import { entriesFromRound, sandboxRoundOf, scoreSandbox } from './sandbox';
import { buildSnapshot, engineDiffers, type LeaderboardSnapshot } from './snapshot';

// ─── A small competition, scored by the host engine ──────────

const TARGET = { lat: 45, lng: 10 };
const NEXT = { lat: 50, lng: 20 };

const SCORING: ScoringSettings = {
  scorer: 'closest',
  dedupe: 'last',
  formula: { terms: [...DEFAULT_FORMULA.terms] },
  ties: { mode: 'standard', tolerance: 0, unit: 'km' },
  teamMode: 'individual',
};

const PLAYERS = ['player-a', 'player-b', 'player-c', 'player-d', 'player-e'];
const TEAMS: HostTeam[] = PLAYERS.map((id) => ({ id, memberIds: [id] }));
const FORMAT: CompetitionFormat = { mode: 'standard' };
const nameOf = (id: string) => id;

function messages(target: { lat: number; lng: number }, kms: number[]): ParsedThreadMessage[] {
  return kms.map((km, i) => ({
    id: `${PLAYERS[i]}-${km}`,
    fingerprint: `${PLAYERS[i]}-${km}`,
    username: PLAYERS[i],
    timestamp: '',
    body: '',
    imageUrls: [],
    hasImageIndicator: true,
    excluded: false,
    reviewed: true,
    source: 'bot',
    entries: [{ playerId: PLAYERS[i], player: PLAYERS[i], coord: getDestination(target, km, 20 + i * 40), sourceLine: '', viaMention: false }],
  }));
}

function snapOf(target: { lat: number; lng: number }, kms: number[]): RoundSnapshot {
  return {
    generation: {} as RoundSnapshot['generation'],
    targets: [{ input: `${target.lat}, ${target.lng}`, lineEndInput: '' }],
    targetMode: 'point',
    circleRadius: 0,
    scoring: SCORING,
    threadMessages: messages(target, kms),
    teams: TEAMS,
  };
}

function round(index: number, target: { lat: number; lng: number }, kms: number[], prior: HostRound[] = []): HostRound {
  const snapshot = snapOf(target, kms);
  return { id: `r${index}`, index, status: 'locked', snapshot, outcome: computeRoundOutcome(snapshot, prior, FORMAT, TEAMS, nameOf) };
}

const R1 = round(1, TARGET, [5, 30, 60, 90, 45]);
const R2 = round(2, NEXT, [40, 8, 70, 25], [R1]);

function publish(extra: Partial<Parameters<typeof buildSnapshot>[0]> = {}): LeaderboardSnapshot {
  return buildSnapshot({
    title: 'Engine Cup',
    rounds: [R1, R2],
    format: FORMAT,
    teams: TEAMS,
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

/** The same board as one published before boards recorded their engine, read back from storage. */
function asBefore(snapshot: LeaderboardSnapshot): LeaderboardSnapshot {
  const copy = JSON.parse(JSON.stringify(snapshot)) as LeaderboardSnapshot;
  delete copy.engine;
  return copy;
}

const replay = (snapshot: LeaderboardSnapshot) =>
  snapshot.rounds.map((r) =>
    scoreSandbox(board.rulesForRound(snapshot, r.index)!, snapshot.scoring!.format, sandboxRoundOf(r), entriesFromRound(r)).rows.map((row) => [
      row.name,
      row.rank,
      row.points,
    ]),
  );

// ─── A new board ─────────────────────────────────────────────

describe('a new board records the scoring engine', () => {
  it('names @tpg-kit/scoring at its version', () => {
    expect(publish().engine).toEqual({ name: '@tpg-kit/scoring', version: SCORING_ENGINE.version });
  });

  it('records it however the board is baked: finished, with the Scoring page hidden, or with no rules at all', () => {
    for (const snap of [publish({ status: 'final' }), publish({ hiddenTabs: ['scoring'] }), publish({ scoring: undefined })]) {
      expect(snap.engine).toEqual(SCORING_ENGINE);
    }
  });

  it('records a copy, so editing a board leaves the engine alone', () => {
    const snap = publish();
    expect(snap.engine).not.toBe(SCORING_ENGINE);
    snap.engine!.version = 'edited';
    expect(SCORING_ENGINE.version).not.toBe('edited');
    expect(publish().engine).toEqual(SCORING_ENGINE);
  });

  it('keeps it through JSON, which is how the Worker stores and serves a board', () => {
    expect((JSON.parse(JSON.stringify(publish())) as LeaderboardSnapshot).engine).toEqual(SCORING_ENGINE);
  });

  it('is still schema version 1: the field is optional and every reader ignores what it does not know', () => {
    expect(publish().schemaVersion).toBe(1);
    expect(board.LEADERBOARD_SCHEMA_VERSION).toBe(1);
  });

  it('changes nothing else on the board', () => {
    const { engine: _engine, ...rest } = publish();
    expect(rest).toEqual(asBefore(publish()));
  });
});

// ─── A board published before ────────────────────────────────

describe('a board baked before boards recorded their engine', () => {
  it('replays to the rows it shows, as a new board does', () => {
    const now = publish();
    const before = asBefore(now);
    expect('engine' in before).toBe(false);
    const shown = before.rounds.map((r) => r.rows.map((row) => [row.name, row.rank, row.points]));
    expect(replay(before)).toEqual(shown);
    expect(replay(now)).toEqual(shown);
  });

  it('gives the same breakdowns', () => {
    const now = publish();
    const before = asBefore(now);
    now.rounds.forEach((r, i) => {
      expect([...roundBreakdowns(before, before.rounds[i])!.entries()]).toEqual([...roundBreakdowns(now, r)!.entries()]);
    });
  });

  it('has nothing to explain a replay with', () => {
    expect(engineDiffers(asBefore(publish()))).toBe(false);
  });
});

// ─── The live round ──────────────────────────────────────────

describe('folding the live round over a board', () => {
  const inPlay: HostRound = { ...R2, botRoundId: 'bot-live' };
  const feed: LiveFeed = {
    asOf: 1,
    round: {
      id: 'bot-live',
      title: 'Live one',
      status: 'open',
      closesAt: null,
      targets: [{ type: 'point', at: { lat: NEXT.lat, lon: NEXT.lng } }],
      posts: R2.snapshot.threadMessages.flatMap((m, i) =>
        m.entries.map((e) => ({
          id: `${m.id}#${i}`,
          player: e.playerId,
          name: e.player,
          lat: e.coord.lat,
          lon: e.coord.lng,
          at: new Date(Date.UTC(2026, 0, 1, 12, i)).toISOString(),
          verified: true,
          late: false,
        })),
      ),
    },
  };
  const held = () =>
    buildSnapshot({
      title: 'Engine Cup',
      rounds: [R1],
      format: FORMAT,
      teams: TEAMS,
      nameOf,
      scorer: 'closest',
      lowerWins: false,
      status: 'live',
      includeImages: false,
      generatedAt: 1,
      scoring: SCORING,
      inPlay,
      heldRound: inPlay,
      liveFeed: true,
    });

  it('keeps the engine the board was published with', () => {
    const published = { ...held(), engine: { name: '@tpg-kit/scoring', version: 'published' } };
    const folded = foldLiveRound(published, feed);
    expect(folded).not.toBe(published);
    expect(folded.rounds.at(-1)!.rows).toHaveLength(4);
    expect(folded.engine).toEqual({ name: '@tpg-kit/scoring', version: 'published' });
  });

  it('gives a board baked before none, and folds it as it does a new one', () => {
    const now = foldLiveRound(held(), feed);
    const before = foldLiveRound(asBefore(held()), feed);
    expect('engine' in before).toBe(false);
    const { engine: _engine, ...rest } = now;
    expect(JSON.parse(JSON.stringify(before))).toEqual(JSON.parse(JSON.stringify(rest)));
  });
});

// ─── engineDiffers ───────────────────────────────────────────

describe('engineDiffers', () => {
  const current = { name: '@tpg-kit/scoring', version: '1.2.0' };

  it('is false for the engine replaying it', () => {
    expect(engineDiffers({ engine: { name: '@tpg-kit/scoring', version: '1.2.0' } }, current)).toBe(false);
  });

  it('is true for another version', () => {
    expect(engineDiffers({ engine: { name: '@tpg-kit/scoring', version: '1.1.0' } }, current)).toBe(true);
    expect(engineDiffers({ engine: { name: '@tpg-kit/scoring', version: '1.2.0-next' } }, current)).toBe(true);
    expect(engineDiffers({ engine: { name: '@tpg-kit/scoring', version: '1.2.0' } }, { ...current, version: '1.2.1' })).toBe(true);
  });

  it('is true for another engine at the same version', () => {
    expect(engineDiffers({ engine: { name: '@other/scoring', version: '1.2.0' } }, current)).toBe(true);
  });

  it('is false for a board that names no engine', () => {
    expect(engineDiffers({}, current)).toBe(false);
    expect(engineDiffers({ engine: undefined }, current)).toBe(false);
  });

  it("is false for a field that isn't a name and a version", () => {
    const odd: unknown[] = [
      null,
      'x',
      7,
      true,
      [],
      {},
      { name: '@other/scoring' },
      { version: '1.1.0' },
      { name: 7, version: '1.1.0' },
      { name: '@other/scoring', version: 7 },
    ];
    for (const engine of odd) expect(engineDiffers({ engine } as Pick<LeaderboardSnapshot, 'engine'>, current), JSON.stringify(engine)).toBe(false);
  });

  it('compares with this package by default', () => {
    expect(engineDiffers(publish())).toBe(false);
    expect(engineDiffers({ engine: { ...SCORING_ENGINE } })).toBe(false);
    expect(engineDiffers({ engine: { ...SCORING_ENGINE, version: `${SCORING_ENGINE.version}-older` } })).toBe(true);
    expect(engineDiffers({ engine: { ...SCORING_ENGINE, name: '@other/scoring' } })).toBe(true);
  });

  it("is the package's export", () => {
    expect(board.engineDiffers).toBe(engineDiffers);
  });
});

// ─── A round's own engine (D50) ──────────────────────────────

describe("a round's engine (D50)", () => {
  const OLDER = { name: SCORING_ENGINE.name, version: '0.0.1' };

  it('is baked from the round, as a copy of what it names', () => {
    const scoredBy = { ...OLDER };
    const snapshot = publish({
      rounds: [
        { ...R1, scoredBy },
        { ...R2, scoredBy: { ...SCORING_ENGINE } },
      ],
    });
    expect(snapshot.rounds.map((r) => r.engine)).toEqual([OLDER, SCORING_ENGINE]);
    expect(snapshot.rounds[0].engine).not.toBe(scoredBy);
    // The board's own engine is still the one that baked it.
    expect(snapshot.engine).toEqual(SCORING_ENGINE);
    expect(snapshot.rounds.map((r) => engineDiffers(r))).toEqual([true, false]);
  });

  it("is absent for a round locked before rounds recorded it: unknown, never the board's", () => {
    const snapshot = publish({ rounds: [R1, { ...R2, scoredBy: { ...OLDER } }] });
    expect('engine' in snapshot.rounds[0]).toBe(false);
    expect(snapshot.rounds.map((r) => engineDiffers(r))).toEqual([false, true]);
    // Not even on a board another engine baked: the round says nothing about who scored it.
    expect(engineDiffers({ ...snapshot, engine: OLDER })).toBe(true);
    expect(engineDiffers(snapshot.rounds[0])).toBe(false);
  });

  it("isn't baked when it isn't a name and a version, and the rest of the round is as before", () => {
    const odd: unknown[] = [null, 'x', 7, [], {}, { name: SCORING_ENGINE.name }, { version: '0.0.1' }, { name: 7, version: '0.0.1' }];
    const plain = publish().rounds[0];
    for (const scoredBy of odd) {
      const baked = publish({ rounds: [{ ...R1, scoredBy } as HostRound, R2] }).rounds[0];
      expect(baked, JSON.stringify(scoredBy)).toEqual(plain);
    }
    // Only the name and the version go: anything else the field holds stays behind.
    const extra = publish({ rounds: [{ ...R1, scoredBy: { ...OLDER, note: 'x' } } as HostRound, R2] }).rounds[0];
    expect(extra.engine).toEqual(OLDER);
  });

  it('is baked for the round in play, as the host publishes it live (scored for the bake, stamped as a lock would)', () => {
    const snapshot = publish({ rounds: [R1, { ...R2, status: 'locked', scoredBy: { ...SCORING_ENGINE } }], liveRoundIndex: 2 });
    expect(snapshot.rounds[1]).toMatchObject({ live: true, engine: SCORING_ENGINE });
  });

  it('leaves a board baked from rounds without one exactly as before', () => {
    const before = publish();
    expect(before.rounds.some((r) => 'engine' in r)).toBe(false);
    const after = publish({ rounds: [{ ...R1, scoredBy: { ...OLDER } }, R2] });
    const { engine: _engine, ...first } = after.rounds[0];
    expect({ ...after, rounds: [first, after.rounds[1]] }).toEqual(before);
  });
});
