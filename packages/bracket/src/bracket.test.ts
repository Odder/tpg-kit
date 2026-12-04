import { describe, it, expect } from 'vitest';
import { parseChallongeModule, fromSnapshot, type TournamentSnapshot } from './challonge';
import { buildBracket, meetingMatch, sideInMatch } from './bracket';
import { forecastBracket, opponentsAt, meetProbability, leafSlots } from './forecast';
import { computeLeverage, knownEntrants, rootingInterest } from './luck';
import { seedCheck, seedAgreement, playedMatches, chalkReport, playerForm, splitDraws } from './analysis';
import { isAntarctic, ANTARCTIC_LIMIT_LAT } from './targets';
import { matchPlayers, type AliasResolver } from '@tpg-kit/worldcup';
import { findMe } from './me';
import type { TMatch, TournamentData } from './types';
import { snapshotS2, snapshotS3 } from './stand-in.test-utils';

// ── Helpers ───────────────────────────────────────────────────────────────

/**
 * A 6-player bracket: two prelim matches, then a round of 4 where the two top
 * seeds have byes, then a final. Small enough to reason about by hand.
 *
 *   M1: 4 vs 5 ┐
 *              ├─ M3: 1 vs W(M1) ┐
 *                                ├─ M5 (final)
 *   M2: 3 vs 6 ┐                 │
 *              ├─ M4: 2 vs W(M2) ┘
 */
function toyTournament(overrides: Partial<TMatch>[] = []): TournamentData {
  const names = ['Ada', 'Bo', 'Cy', 'Di', 'Ed', 'Fi'];
  const participants = names.map((name, i) => ({ id: 100 + i, seed: i + 1, name }));
  const p = (seed: number) => ({ kind: 'player' as const, participantId: 99 + seed });
  const w = (matchId: number) => ({ kind: 'winner' as const, matchId });
  const base: TMatch[] = [
    { id: 1, label: 'A', round: 1, sides: [p(4), p(5)], winnerId: null, scores: null, state: 'pending' },
    { id: 2, label: 'B', round: 1, sides: [p(3), p(6)], winnerId: null, scores: null, state: 'pending' },
    { id: 3, label: 'C', round: 2, sides: [p(1), w(1)], winnerId: null, scores: null, state: 'pending' },
    { id: 4, label: 'D', round: 2, sides: [p(2), w(2)], winnerId: null, scores: null, state: 'pending' },
    { id: 5, label: 'E', round: 3, sides: [w(3), w(4)], winnerId: null, scores: null, state: 'pending' },
  ];
  const matches = base.map((m) => {
    const patch = overrides.find((o) => o.id === m.id);
    return patch ? { ...m, ...patch } : m;
  });
  return {
    slug: 'toy',
    name: 'Toy',
    season: null,
    state: 'underway',
    progress: 0,
    participants,
    matches,
    roundTitles: new Map(),
    fetchedAt: 0,
  };
}

/** Bradley–Terry win matrix from ratings, so no two players are equal. */
function winMatrix(ratings: number[]): Float64Array {
  const n = ratings.length;
  const out = new Float64Array(n * n);
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) {
      out[i * n + j] = i === j ? 0.5 : ratings[i] / (ratings[i] + ratings[j]);
    }
  }
  return out;
}

/** Seed 1 always wins, seed 2 beats everyone but seed 1, and so on. */
function seedOrderMatrix(n: number): Float64Array {
  const out = new Float64Array(n * n);
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) out[i * n + j] = i === j ? 0.5 : i < j ? 1 : 0;
  }
  return out;
}

// ── Parsing ───────────────────────────────────────────────────────────────

describe('parseChallongeModule', () => {
  const store = {
    tournament: { state: 'underway', progress_meter: 50, tournament_type: 'single elimination' },
    rounds: [{ number: 1, title: 'Round 1' }],
    matches_by_round: {
      '1': [
        {
          identifier: 1,
          raw_identifier: 'A',
          round: 1,
          state: 'complete',
          player1: { id: 7, seed: 2, display_name: 'Bo' },
          player2: { id: 8, seed: 3, display_name: 'Cy' },
          player1_prereq_identifier: null,
          player2_prereq_identifier: null,
          scores: [1, 0],
          winner_id: 7,
        },
      ],
      '2': [
        {
          identifier: 2,
          raw_identifier: 'B',
          round: 2,
          state: 'open',
          // Challonge fills in the resolved player *and* keeps the prereq once
          // a match has been played — the prereq has to win, or the tree falls apart.
          player1: { id: 6, seed: 1, display_name: 'Ada' },
          player2: { id: 7, seed: 2, display_name: 'Bo' },
          player1_prereq_identifier: null,
          player2_prereq_identifier: 1,
          scores: null,
          winner_id: null,
        },
      ],
    },
  };
  const html = `<html><script>window._initialStoreState['TournamentStore'] = ${JSON.stringify(
    store,
  )}; window._initialStoreState['ThemeStore'] = {};</script></html>`;

  it('lifts the tournament out of the embed page', () => {
    const data = parseChallongeModule(html, 'tpgtournament3', 123);
    expect(data.name).toBe('TPG Tournament — Season 3');
    expect(data.season).toBe(3);
    expect(data.progress).toBe(50);
    expect(data.matches).toHaveLength(2);
    expect(data.participants.map((p) => p.name)).toEqual(['Ada', 'Bo', 'Cy']);
    expect(data.fetchedAt).toBe(123);
  });

  it('prefers the prereq over the resolved player', () => {
    const data = parseChallongeModule(html, 'tpgtournament3', 0);
    const second = data.matches.find((m) => m.id === 2)!;
    expect(second.sides[0]).toEqual({ kind: 'player', participantId: 6 });
    expect(second.sides[1]).toEqual({ kind: 'winner', matchId: 1 });
  });

  it('stops at the end of the object, not the end of the line', () => {
    const data = parseChallongeModule(html, 'x', 0);
    expect(data.matches[0].state).toBe('complete');
    expect(data.matches[0].winnerId).toBe(7);
  });

  it('complains rather than half-parsing an unknown page', () => {
    expect(() => parseChallongeModule('<html>nope</html>', 'x', 0)).toThrow(/bracket data/i);
  });
});

// ── Structure ─────────────────────────────────────────────────────────────

describe('buildBracket', () => {
  const bracket = buildBracket(toyTournament());

  it('names rounds by how much of the field is actually in them', () => {
    expect(bracket.rounds.map((r) => r.label)).toEqual(['Preliminary', 'Semifinals', 'Final']);
    expect(bracket.rounds.map((r) => r.entrants)).toEqual([4, 4, 2]);
  });

  it('gives every player a route to the final', () => {
    const ada = bracket.participants[0];
    const fi = bracket.participants[5];
    expect(bracket.pathOf.get(ada.id)).toEqual([3, 5]);
    expect(bracket.pathOf.get(fi.id)).toEqual([2, 4, 5]);
  });

  it('finds the one place two players can meet', () => {
    const [ada, bo, , di, ed] = bracket.participants;
    expect(meetingMatch(bracket, di.id, ed.id)?.id).toBe(1);
    expect(meetingMatch(bracket, ada.id, ed.id)?.id).toBe(3);
    expect(meetingMatch(bracket, ada.id, bo.id)?.id).toBe(5);
  });

  it('knows which side a player comes in on, even after they lose', () => {
    const [ada, , , , ed] = bracket.participants;
    expect(sideInMatch(bracket, ada.id, 3)).toBe(0);
    expect(sideInMatch(bracket, ed.id, 3)).toBe(1);
    expect(sideInMatch(bracket, ed.id, 5)).toBe(0);
    expect(sideInMatch(bracket, ada.id, 4)).toBeNull();
  });

  it('orders matches top-to-bottom within a round', () => {
    expect(bracket.rounds[0].matches.map((m) => m.id)).toEqual([1, 2]);
    expect(bracket.nodeById.get(1)!.order).toBe(0);
    expect(bracket.nodeById.get(2)!.order).toBe(1);
  });

  it("refuses anything that isn't a single-elimination bracket", () => {
    const data = toyTournament();
    data.matches = data.matches.filter((m) => m.id !== 5);
    expect(() => buildBracket(data)).toThrow(/single-elimination/);
  });
});

// ── Forecast ──────────────────────────────────────────────────────────────

describe('forecastBracket', () => {
  const bracket = buildBracket(toyTournament());
  const n = bracket.participants.length;

  it('produces a proper probability distribution over champions', () => {
    const f = forecastBracket(bracket, winMatrix([6, 5, 4, 3, 2, 1]));
    const total = [...f.champion].reduce((a, b) => a + b, 0);
    expect(total).toBeCloseTo(1, 12);
    // Everyone either wins it or goes out in exactly one round.
    for (let i = 0; i < n; i++) {
      const exits = bracket.rounds.reduce((acc, r) => acc + f.exitByRound.get(r.round)![i], 0);
      expect(exits + f.champion[i]).toBeCloseTo(1, 12);
    }
  });

  it('gives the bye seeds a free pass into round two', () => {
    const f = forecastBracket(bracket, winMatrix([6, 5, 4, 3, 2, 1]));
    const reach1 = f.reachByRound.get(1)!;
    const reach2 = f.reachByRound.get(2)!;
    expect(reach1[0]).toBe(0); // Ada isn't in the prelims…
    expect(reach2[0]).toBe(1); // …but is certain to be in round two.
    expect(reach1[3]).toBe(1); // Di has to play the prelim.
  });

  it('is exact when the outcome is', () => {
    const f = forecastBracket(bracket, seedOrderMatrix(n));
    expect(f.champion[0]).toBeCloseTo(1, 12);
    expect(f.expWins[0]).toBeCloseTo(2, 12); // two matches, both won
    expect(f.expWins[5]).toBeCloseTo(0, 12); // bottom seed wins nothing
  });

  it('conditions on results that already happened', () => {
    // Bottom seed Fi knocks out Cy, then the model takes over again.
    const data = toyTournament([{ id: 2, state: 'complete', winnerId: 105, scores: [0, 1] }]);
    const played = buildBracket(data);
    const f = forecastBracket(played, seedOrderMatrix(n));
    expect(f.reachByRound.get(2)![5]).toBeCloseTo(1, 12);
    expect(f.champion[2]).toBe(0); // Cy is out, whatever the model thinks
  });

  it('ignores results when asked to', () => {
    const data = toyTournament([{ id: 2, state: 'complete', winnerId: 105, scores: [0, 1] }]);
    const played = buildBracket(data);
    const blind = forecastBracket(played, seedOrderMatrix(n), { pinResults: false });
    expect(blind.reachByRound.get(2)![2]).toBeCloseTo(1, 12); // Cy back in
  });

  it('reads opponents off the other side of the draw', () => {
    const f = forecastBracket(bracket, winMatrix([6, 5, 4, 3, 2, 1]));
    const forAda = opponentsAt(f, bracket, 0, 3);
    expect(forAda.map((o) => bracket.participants[o.index].name).sort()).toEqual(['Di', 'Ed']);
    expect(forAda.reduce((a, o) => a + o.p, 0)).toBeCloseTo(1, 12);
  });

  it('only lets two players meet where their routes cross', () => {
    const f = forecastBracket(bracket, winMatrix([6, 5, 4, 3, 2, 1]));
    const meetInFinal = meetProbability(f, meetingMatch(bracket, 100, 101), 0, 1);
    expect(meetInFinal).toBeGreaterThan(0);
    expect(meetInFinal).toBeLessThan(1);
    // Di and Ed are drawn against each other, so they meet for certain.
    expect(meetProbability(f, meetingMatch(bracket, 103, 104), 3, 4)).toBeCloseTo(1, 12);
  });

  it('re-seeds the draw when handed an assignment', () => {
    const slots = leafSlots(bracket);
    expect(slots).toHaveLength(6);
    // Hand the bottom seed the top seed's bye slot and vice versa.
    const order = Int32Array.from(slots.map((s) => s.participantIndex));
    const topSlot = slots.findIndex((s) => s.participantIndex === 0);
    const bottomSlot = slots.findIndex((s) => s.participantIndex === 5);
    [order[topSlot], order[bottomSlot]] = [order[bottomSlot], order[topSlot]];
    const f = forecastBracket(bracket, seedOrderMatrix(n), { assignment: order });
    expect(f.reachByRound.get(1)![0]).toBe(1); // Ada now has to play the prelim
    expect(f.champion[0]).toBeCloseTo(1, 12); // and still wins it, she's unbeatable
  });
});

// ── Leverage ──────────────────────────────────────────────────────────────

describe('leverage', () => {
  it('only rates matches where both players are known', () => {
    const bracket = buildBracket(toyTournament());
    const lev = computeLeverage(bracket, winMatrix([6, 5, 4, 3, 2, 1]));
    // The prelims are set; the round-two matches are still waiting on them.
    expect(lev.map((l) => l.matchId).sort()).toEqual([1, 2]);
  });

  it('picks up a player once their feeder match is decided', () => {
    const data = toyTournament([{ id: 1, state: 'complete', winnerId: 103, scores: [1, 0] }]);
    const bracket = buildBracket(data);
    expect(knownEntrants(bracket, bracket.matchById.get(3)!)).toEqual([100, 103]);
    const lev = computeLeverage(bracket, winMatrix([6, 5, 4, 3, 2, 1]));
    expect(lev.map((l) => l.matchId).sort()).toEqual([2, 3]);
  });

  it('tells a bystander who to root for', () => {
    const bracket = buildBracket(toyTournament());
    const lev = computeLeverage(bracket, winMatrix([6, 5, 4, 3, 2, 1]));
    // Ada meets the winner of M1 next, so she wants the weaker one (Ed).
    const forAda = rootingInterest(lev, 0).find((r) => r.matchId === 1)!;
    expect(forAda.delta).toBeLessThan(0); // side 0 is Di, the stronger player
  });
});

// ── Analysis ──────────────────────────────────────────────────────────────

describe('analysis', () => {
  const bracket = buildBracket(toyTournament());

  it('agrees with a seeding that matches the model, and not with one that reverses it', () => {
    const withModel = seedCheck(bracket, Float64Array.from([6, 5, 4, 3, 2, 1]));
    expect(seedAgreement(withModel)).toBeCloseTo(1, 12);
    const reversed = seedCheck(bracket, Float64Array.from([1, 2, 3, 4, 5, 6]));
    expect(seedAgreement(reversed)).toBeCloseTo(-1, 12);
    expect(reversed[0].delta).toBe(1 - 6);
  });

  it('splits ties down the middle', () => {
    const win = Float64Array.from([0, 0.3, 0.5, 0]);
    const draw = Float64Array.from([0, 0.4, 0.4, 0]);
    expect([...splitDraws(win, draw)]).toEqual([0, 0.5, 0.7, 0]);
  });

  it('scores results against what the model expected', () => {
    const data = toyTournament([
      { id: 1, state: 'complete', winnerId: 104, scores: [0, 1] }, // seed 5 beats seed 4
      { id: 2, state: 'complete', winnerId: 102, scores: [1, 0] }, // seed 3 holds
    ]);
    const played = buildBracket(data);
    const win = winMatrix([6, 5, 4, 3, 2, 1]);
    const results = playedMatches(played, win);
    expect(results).toHaveLength(2);

    const upset = results.find((r) => r.match.id === 1)!;
    expect(upset.winnerProb).toBeLessThan(0.5);
    expect(upset.winnerSeed).toBe(5);

    const chalk = chalkReport(results);
    expect(chalk.played).toBe(2);
    expect(chalk.favouriteWins).toBe(1);
    expect(chalk.seedWins).toBe(1);

    const form = playerForm(played, results);
    expect(form.get(4)!.wins).toBe(1);
    expect(form.get(4)!.delta).toBeGreaterThan(0);
    expect(form.get(3)!.delta).toBeLessThan(0);
    expect(form.get(0)!.played).toBe(0);
  });
});

// ── Targets ───────────────────────────────────────────────────────────────

describe('the target pool', () => {
  it('treats everything below the treaty line as Antarctica', () => {
    expect(isAntarctic({ lat: -78, lng: 0 })).toBe(true);
    expect(isAntarctic({ lat: ANTARCTIC_LIMIT_LAT - 0.1, lng: 0 })).toBe(true);
    // Ushuaia and Invercargill are not Antarctica.
    expect(isAntarctic({ lat: -54.8, lng: -68.3 })).toBe(false);
    expect(isAntarctic({ lat: -46.4, lng: 168.35 })).toBe(false);
  });
});

// ── Name matching ─────────────────────────────────────────────────────────

describe('matching a roster name to tracker data', () => {
  const users = [
    { discord_id: 'tracker:lisa', name: 'Лиса', username: 'Лиса', pointCount: 900, aliases: [] },
    { discord_id: 'tracker:tomo', name: 'Tomo', username: 'Tomo', pointCount: 500, aliases: [] },
  ];

  it('gives up on two spellings with nothing in common', () => {
    const matched = matchPlayers(['Kuro'], users, {});
    expect(matched.get('Kuro')!.sourceId).toBeNull();
  });

  /** A map that knows "Kuro" and "Лиса" are the Discord account `kuro`. */
  const aliasMap: AliasResolver = {
    namesFor: (name) => (/^(kuro|лиса)$/i.test(name.trim()) ? ['Kuro', 'Лиса'] : [name]),
    handleFor: (name) => (/^(kuro|лиса)$/i.test(name.trim()) ? 'kuro' : null),
  };

  it('bridges them through the community alias map', () => {
    const matched = matchPlayers(['Kuro'], users, {}, aliasMap);
    expect(matched.get('Kuro')!.sourceId).toBe('tracker:lisa');
    expect(matched.get('Kuro')!.confidence).toBe('alias');
  });

  it('works when only the tracker side is in the map', () => {
    // The roster name is unknown to the map; the tracker's is not. Expanding
    // only the roster name — the way this used to work — would miss it.
    const oneSided: AliasResolver = {
      namesFor: (name) => (name === 'Лиса' ? ['Лиса', 'Kuro'] : [name]),
      handleFor: (name) => (name === 'Лиса' ? 'kuro' : null),
    };
    const matched = matchPlayers(['Kuro'], users, {}, oneSided);
    expect(matched.get('Kuro')!.sourceId).toBe('tracker:lisa');
  });

  it('still prefers a direct hit over an alias', () => {
    const matched = matchPlayers(['Tomo'], users, {}, aliasMap);
    expect(matched.get('Tomo')!.sourceId).toBe('tracker:tomo');
    expect(matched.get('Tomo')!.confidence).toBe('exact');
  });

  it('leaves a name the map has never seen unmatched', () => {
    const matched = matchPlayers(['Nils'], users, {}, aliasMap);
    expect(matched.get('Nils')!.sourceId).toBeNull();
  });
});

describe('finding the signed-in user in the draw', () => {
  const participants = [
    { id: 1, seed: 1, name: 'Arden' },
    { id: 2, seed: 2, name: 'Bramble' },
    { id: 3, seed: 3, name: 'Kuro' },
  ];

  it('matches on either Discord name', () => {
    expect(findMe('t', participants, ['Arden', 'arde'])?.index).toBe(0);
    expect(findMe('t', participants, [null, 'Bramble'])?.confidence).toBe('exact');
  });

  it('finds you by Discord account, not by how the name is spelled', () => {
    // Signed in as the account `lisa`; entered on Challonge as "Kuro".
    const map: AliasResolver = {
      namesFor: (name) => (/^(kuro|лиса|lisa)$/i.test(name) ? ['Kuro', 'Лиса'] : [name]),
      handleFor: (name) => (/^(kuro|лиса|lisa)$/i.test(name) ? 'lisa' : null),
    };
    expect(findMe('t', participants, ['lisa'], map)).toMatchObject({
      index: 2,
      confidence: 'identity',
    });
    // Without the map there's nothing to go on.
    expect(findMe('t', participants, ['lisa'])).toBeNull();
  });

  it("returns nothing when the account isn't in the draw", () => {
    expect(findMe('t', participants, ['Cellery'])).toBeNull();
  });

  it('remembers a manual pick, and a "not me"', () => {
    // The app keeps the picks (by tournament slug) and hands them in.
    expect(findMe('t2', participants, ['Arden'], undefined, { t2: 'Bramble' })).toMatchObject({
      index: 1,
      confidence: 'manual',
    });
    expect(findMe('t2', participants, ['Arden'], undefined, { t2: null })).toBeNull();
  });
});

// ── The snapshot stand-ins ────────────────────────────────────────────────

describe('the snapshot stand-ins', () => {
  // The real snapshots aren't in git (D24): these stand-ins have their shapes (stand-in.test-utils.ts).
  // Counts are asserted only where the shape fixes them. The invariants are what must hold.
  it.each([
    ['stand-in-s3', snapshotS3 as unknown as TournamentSnapshot],
    ['stand-in-s2', snapshotS2 as unknown as TournamentSnapshot],
  ])('%s builds into a solvable bracket', (_slug, snap) => {
    const bracket = buildBracket(fromSnapshot(snap));
    const players = bracket.participants.length;
    expect(players).toBeGreaterThan(60);
    expect(bracket.rounds.length).toBeGreaterThanOrEqual(6);
    expect(bracket.rounds[bracket.rounds.length - 1].label).toBe('Final');
    expect(bracket.rounds[bracket.rounds.length - 1].matches).toHaveLength(1);
    expect(bracket.quadrants).toHaveLength(4);
    // Every player belongs to exactly one section of the draw.
    const inSections = bracket.quadrants.reduce((acc, q) => acc + q.participants.length, 0);
    expect(inSections).toBe(players);
    // And to exactly one entry match, with a route from it to the final.
    expect(bracket.entryMatchOf.size).toBe(players);
    for (const p of bracket.participants) {
      const path = bracket.pathOf.get(p.id)!;
      expect(path[path.length - 1]).toBe(bracket.root.match.id);
    }

    const f = forecastBracket(bracket, winMatrix(bracket.participants.map((p) => 1 / p.seed)));
    expect([...f.champion].reduce((a, b) => a + b, 0)).toBeCloseTo(1, 9);
  });

  it('reports season 2 as finished, with a champion', () => {
    const bracket = buildBracket(fromSnapshot(snapshotS2 as unknown as TournamentSnapshot));
    const win = winMatrix(bracket.participants.map((p) => 1 / p.seed));
    const results = playedMatches(bracket, win);
    expect(results).toHaveLength(85);
    const f = forecastBracket(bracket, win);
    const champion = f.champion.findIndex((p) => p > 0.999);
    expect(champion).toBeGreaterThanOrEqual(0);
    expect(computeLeverage(bracket, win)).toHaveLength(0);
  });
});
