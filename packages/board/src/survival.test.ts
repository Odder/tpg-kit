// The live-round survival split: eliminated / not submitted / at risk / safe.

import { describe, it, expect } from 'vitest';
import { gauntletLive, ladderPlaces, liveRoundOrdinal, survivalLabel, survivalOf } from './survival';
import type { LeaderboardSnapshot, SnapshotRound, SnapshotRow } from './snapshot';
import type { Standings, StandingsRow } from '@tpg-kit/scoring';

function row(key: string, rank: number): SnapshotRow {
  return {
    rank,
    name: key,
    players: [key],
    playerIds: [key],
    coord: { lat: 0, lng: 0 },
    sourceCoords: [],
    distanceKm: rank * 100,
    points: 0,
  };
}

function standingsRow(key: string, rank: number, eliminatedRound?: number): StandingsRow {
  return { key, name: key, total: 0, perRound: [], rank, ...(eliminatedRound ? { eliminatedRound } : {}) };
}

/**
 * One locked round + a live round 2. Seven players: p7 went out in round 1;
 * the engine's provisional round-2 cut is p5 (worst submitter) + p6 (no-show,
 * scored worst) — so the resolved cut count is 2. Submitters this round:
 * p1, p2, p5. p3/p4/p6 haven't submitted.
 */
function fixture(): { snapshot: LeaderboardSnapshot; st: Standings } {
  const liveRound: SnapshotRound = {
    index: 2,
    summary: '',
    targetMode: 'point',
    targets: [],
    rows: [row('p1', 1), row('p2', 2), row('p5', 3)],
    live: true,
  };
  const st: Standings = {
    kind: 'gauntlet',
    roundCount: 2,
    rows: [
      standingsRow('p1', 1),
      standingsRow('p2', 2),
      standingsRow('p3', 3),
      standingsRow('p4', 4),
      standingsRow('p5', 5, 2),
      standingsRow('p6', 6, 2),
      standingsRow('p7', 7, 1),
    ],
  };
  const snapshot = {
    status: 'live',
    standings: st,
    rounds: [{ ...liveRound, index: 1, live: undefined }, liveRound],
  } as unknown as LeaderboardSnapshot;
  return { snapshot, st };
}

describe('gauntletLive', () => {
  it('resolves the cut count from the provisional cut (stable even for % cuts)', () => {
    const { snapshot, st } = fixture();
    expect(gauntletLive(snapshot, st)?.cutCount).toBe(2);
  });

  it('splits the hot seat: bottom-N submitters at risk, active no-shows not submitted', () => {
    const { snapshot, st } = fixture();
    const lv = gauntletLive(snapshot, st)!;
    // p5 is engine-flagged and submitted; p2 fills the second cut slot as the
    // next-worst submitter. p6 is engine-flagged but a no-show — not "at risk".
    expect([...lv.atRisk].sort()).toEqual(['p2', 'p5']);
    expect([...lv.notSubmitted].sort()).toEqual(['p3', 'p4', 'p6']);
  });

  it('exposes the engine cut verbatim — who is out if the round locked now', () => {
    const { snapshot, st } = fixture();
    const lv = gauntletLive(snapshot, st)!;
    expect([...lv.provisionalCut].sort()).toEqual(['p5', 'p6']);
  });

  it('never marks prior-round eliminations as pending', () => {
    const { snapshot, st } = fixture();
    const lv = gauntletLive(snapshot, st)!;
    expect(lv.atRisk.has('p7')).toBe(false);
    expect(lv.notSubmitted.has('p7')).toBe(false);
  });

  it('is null when no round is live', () => {
    const { snapshot, st } = fixture();
    const done = { ...snapshot, status: 'final' } as LeaderboardSnapshot;
    expect(gauntletLive(done, st)).toBeNull();
  });
});

describe('survivalOf', () => {
  it('maps every player to one of the four states during a live round', () => {
    const { snapshot, st } = fixture();
    const lv = gauntletLive(snapshot, st);
    const byKey = Object.fromEntries(st.rows.map((r) => [r.key, survivalOf(r, lv)]));
    expect(byKey).toEqual({
      p1: 'safe',
      p2: 'at-risk',
      p3: 'not-submitted',
      p4: 'not-submitted',
      p5: 'at-risk',
      p6: 'not-submitted',
      p7: 'eliminated',
    });
  });

  it('falls back to eliminated/safe when no round is live', () => {
    const { st } = fixture();
    const byKey = Object.fromEntries(st.rows.map((r) => [r.key, survivalOf(r, null)]));
    expect(byKey.p1).toBe('safe');
    expect(byKey.p5).toBe('eliminated');
    expect(byKey.p6).toBe('eliminated');
    expect(byKey.p7).toBe('eliminated');
  });
});

/**
 * A competitor the HOST removed by hand mid-round. Unlike the cut, that's a
 * decision already taken — the board must show it as settled, and must not let
 * it distort the picture for everyone else.
 */
describe('gauntletLive — hand-picked eliminations', () => {
  /** p6 (a no-show the engine would have cut anyway) removed by the host. */
  function handPicked() {
    const { snapshot, st } = fixture();
    const rounds = snapshot.rounds.map((r, i) => (i === 1 ? { ...r, manualEliminated: ['p6'] } : r));
    return { snapshot: { ...snapshot, rounds } as LeaderboardSnapshot, st };
  }

  it('reads as out, not as a pending no-show', () => {
    const { snapshot, st } = handPicked();
    const lv = gauntletLive(snapshot, st)!;
    expect(lv.manualOut.has('p6')).toBe(true);
    expect(lv.notSubmitted.has('p6')).toBe(false);
    expect(lv.atRisk.has('p6')).toBe(false);
    expect(survivalOf(st.rows.find((r) => r.key === 'p6')!, lv)).toBe('eliminated');
  });

  it('leaves the cut to the rules — the count drops to the auto cut alone', () => {
    const { snapshot, st } = handPicked();
    const lv = gauntletLive(snapshot, st)!;
    // Was 2 (p5 + the no-show p6); the host's own pick isn't part of the cut.
    expect(lv.cutCount).toBe(1);
    expect([...lv.atRisk]).toEqual(['p5']);
  });

  it("a prior round's hand-pick still just reads as eliminated", () => {
    const { snapshot, st } = fixture();
    const rounds = snapshot.rounds.map((r, i) => (i === 0 ? { ...r, manualEliminated: ['p7'] } : r));
    const lv = gauntletLive({ ...snapshot, rounds } as LeaderboardSnapshot, st)!;
    expect(survivalOf(st.rows.find((r) => r.key === 'p7')!, lv)).toBe('eliminated');
    expect(lv.cutCount).toBe(2); // untouched — p7 went out a round ago
  });
});

describe('ladderPlaces', () => {
  /** The ladder as the Overview lays it out, with p2 and p5 tied 2nd this round. */
  function ladder() {
    const { snapshot, st } = fixture();
    const order = ['p1', 'p2', 'p5', 'p3', 'p4', 'p6', 'p7'];
    const rows = order.map((k) => st.rows.find((r) => r.key === k)!);
    const roundRank = (k: string) => (({ p1: 1, p2: 2, p5: 2 }) as Record<string, number>)[k];
    return { rows, live: gauntletLive(snapshot, st), roundRank };
  }

  it('lets a tie in the round share a place, then skips (standard)', () => {
    const { rows, live, roundRank } = ladder();
    expect(ladderPlaces(rows, live, roundRank, 'standard')).toEqual([1, 2, 2, 4, 5, 6, 7]);
  });

  it('continues straight after a tie (dense)', () => {
    const { rows, live, roundRank } = ladder();
    expect(ladderPlaces(rows, live, roundRank, 'dense')).toEqual([1, 2, 2, 3, 4, 5, 6]);
  });

  it('never ties the eliminated with someone still in', () => {
    const { st } = fixture();
    const rows = ['p1', 'p2', 'p5'].map((k) => st.rows.find((r) => r.key === k)!);
    // No live round: p5's provisional cut is now final.
    expect(ladderPlaces(rows, null, (k) => (k === 'p1' ? 1 : 2), 'standard')).toEqual([1, 2, 3]);
  });
});

/**
 * Published with its target and no feed folded over it: a paused feed, or a
 * viewer who isn't a member. The board knows nothing about who has played.
 */
describe('a round the board only has the target of', () => {
  function onlyTarget() {
    const st: Standings = {
      kind: 'gauntlet',
      roundCount: 1,
      rows: [standingsRow('p1', 1), standingsRow('p2', 2), standingsRow('p3', 3, 1)],
    };
    const bare: SnapshotRound = {
      index: 2,
      summary: '',
      targetMode: 'point',
      targets: [{ coord: { lat: 1, lng: 2 } }],
      rows: [],
      live: true,
      botRoundId: 'b2',
    };
    const snapshot = {
      status: 'live',
      standings: st,
      rounds: [{ index: 1, summary: 'Done.', targetMode: 'point', targets: [], rows: [row('p1', 1), row('p2', 2), row('p3', 3)] }, bare],
    } as unknown as LeaderboardSnapshot;
    return { snapshot, st };
  }

  it('has no live picture, so nobody reads as at risk or missing', () => {
    const { snapshot, st } = onlyTarget();
    expect(liveRoundOrdinal(snapshot)).toBeNull();
    expect(gauntletLive(snapshot, st)).toBeNull();
  });

  it('leaves the earlier cut standing and calls nobody safe', () => {
    const { snapshot, st } = onlyTarget();
    const labels = st.rows.map((r) => survivalLabel(snapshot, survivalOf(r, gauntletLive(snapshot, st))));
    expect(labels).toEqual(['in', 'in', 'out']);
  });

  it('still counts a live round the engine scored with nothing in it', () => {
    const { snapshot, st } = onlyTarget();
    const rounds = [snapshot.rounds[0], { ...snapshot.rounds[1], summary: 'No submissions yet.' }];
    const scored = { ...snapshot, rounds } as LeaderboardSnapshot;
    expect(liveRoundOrdinal(scored)).toBe(2);
    expect(gauntletLive(scored, st)?.notSubmitted).toEqual(new Set(['p1', 'p2']));
  });
});
