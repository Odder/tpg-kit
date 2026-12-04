import { describe, it, expect } from 'vitest';
import { parseWorldCupCsv } from './api';
import { buildGroupTable, rankRunnersUp, matchOutcome, R32_TEMPLATE, type MatchScore } from './standings';
import { runTournamentSimulation, computeMatchupStats, getKnockoutPath, computeDrawLuckMonteCarlo, type SimInput } from './simulate';
import { matchPlayers } from './matching';
import type { User } from '@tpg-kit/import';
import type { WCMatch } from './types';

// ── CSV parsing ──────────────────────────────────────────────────────────

const SAMPLE_CSV = `Date,Round,Group,Player 1,Player 2,Player 1 Score,Player 2 Score
6/11/2026,Group,Group A,Alice,Bob,12.5,200
6/11/2026,Group,Group A,Carol,Dave,,
6/12/2026,Group,Group B,Eve,Frank,5,9
7/1/2026,R32,,Alice,Eve,100,50
7/2/2026,R16,,Eve,Zoe,,
`;

describe('parseWorldCupCsv', () => {
  it('parses matches, roster and groups', () => {
    const data = parseWorldCupCsv(SAMPLE_CSV, 0);
    expect(data.matches).toHaveLength(5);
    expect(data.players.map((p) => p.name)).toEqual(['Alice', 'Bob', 'Carol', 'Dave', 'Eve', 'Frank']);
    expect(data.groups.get('Group A')).toEqual(['Alice', 'Bob', 'Carol', 'Dave']);
    expect(data.playedGroupMatches).toBe(2);
    expect(data.totalGroupMatches).toBe(3);
    expect(data.playedKnockoutMatches).toBe(1);
    expect(data.scheduledKnockoutMatches).toBe(2);
  });

  it('keeps empty scores as null', () => {
    const data = parseWorldCupCsv(SAMPLE_CSV, 0);
    const unplayed = data.matches.find((m) => m.p1 === 'Carol');
    expect(unplayed?.s1).toBeNull();
    expect(unplayed?.s2).toBeNull();
  });
});

// ── Scoring & standings ──────────────────────────────────────────────────

describe('matchOutcome', () => {
  it('awards the win to the closer player, no matter the margin', () => {
    expect(matchOutcome(5, 100)).toBe('p1');
    expect(matchOutcome(100, 5)).toBe('p2');
    expect(matchOutcome(20, 30)).toBe('p1'); // no 10 km draw band — closer wins
    expect(matchOutcome(20, 20.001)).toBe('p1');
  });

  it('only an exact distance tie is a (theoretical) draw', () => {
    expect(matchOutcome(20, 20)).toBe('draw');
  });
});

describe('buildGroupTable', () => {
  const members = ['A', 'B', 'C', 'D'];

  it('orders by points, then resolves a 2-way tie by head-to-head', () => {
    // A beats B and C; B beats C and D and A?? — craft: A and B both 6 pts,
    // A won the head-to-head but has the worse cumulative distance.
    const results: MatchScore[] = [
      { p1: 'A', p2: 'B', s1: 10, s2: 500 }, // A wins h2h
      { p1: 'A', p2: 'C', s1: 10, s2: 500 },
      { p1: 'B', p2: 'C', s1: 10, s2: 500 },
      { p1: 'B', p2: 'D', s1: 10, s2: 500 },
      { p1: 'A', p2: 'D', s1: 900, s2: 10 }, // D beats A → A,B both 6 pts; A dist 920 vs B dist 520
      { p1: 'C', p2: 'D', s1: 10, s2: 500 },
    ];
    const table = buildGroupTable('Group X', members, results);
    expect(table[0].name).toBe('A'); // h2h beats distance
    expect(table[1].name).toBe('B');
  });

  it('falls back to cumulative distance when the head-to-head tied exactly', () => {
    const results: MatchScore[] = [
      { p1: 'A', p2: 'B', s1: 50, s2: 50 }, // exact tie (theoretical)
      { p1: 'A', p2: 'C', s1: 10, s2: 500 },
      { p1: 'B', p2: 'D', s1: 20, s2: 500 },
    ];
    // A: 1+3=4 pts dist 60, B: 1+3=4 pts dist 70 → A first on distance
    const table = buildGroupTable('Group X', members, results);
    expect(table[0].name).toBe('A');
    expect(table[1].name).toBe('B');
  });

  it('resolves a 3-way tie with a mini-table among the tied players', () => {
    // A, B, C all beat D... no: make A,B,C tied on 3 pts via a cycle plus D results.
    // Cycle: A beats B, B beats C, C beats A → each 3 pts from the cycle.
    // D loses everything. Mini-table is also cyclic (3 pts each) → distance decides.
    const results: MatchScore[] = [
      { p1: 'A', p2: 'B', s1: 10, s2: 100 },
      { p1: 'B', p2: 'C', s1: 20, s2: 200 },
      { p1: 'C', p2: 'A', s1: 30, s2: 300 },
      { p1: 'A', p2: 'D', s1: 600, s2: 700 }, // draw? no: 100 gap → A wins
      { p1: 'B', p2: 'D', s1: 5, s2: 700 },
      { p1: 'C', p2: 'D', s1: 5, s2: 700 },
    ];
    // Points: A 6 (beat B, D), B 6 (beat C, D), C 6 (beat A, D), D 0.
    // Mini-table among A/B/C: cycle, 3 pts each → cumulative distance decides:
    // A: 10+300+600=910, B: 100+20+5=125, C: 200+30+5=235 → B, C, A.
    const table = buildGroupTable('Group X', members, results);
    expect(table.map((r) => r.name)).toEqual(['B', 'C', 'A', 'D']);
    expect(table[3].name).toBe('D');
  });
});

describe('rankRunnersUp', () => {
  it('sorts by points then lowest distance', () => {
    const rows = [
      { name: 'X', group: 'Group A', played: 3, wins: 1, draws: 1, losses: 1, points: 4, distance: 900 },
      { name: 'Y', group: 'Group B', played: 3, wins: 2, draws: 0, losses: 1, points: 6, distance: 1200 },
      { name: 'Z', group: 'Group C', played: 3, wins: 1, draws: 1, losses: 1, points: 4, distance: 300 },
    ];
    expect(rankRunnersUp(rows).map((r) => r.name)).toEqual(['Y', 'Z', 'X']);
  });
});

describe('R32_TEMPLATE', () => {
  it('uses every group winner once and every wildcard rank 1–15 once', () => {
    const groups = new Set<string>();
    const ranks = new Set<number>();
    for (const t of R32_TEMPLATE) {
      for (const slot of [t.p1, t.p2]) {
        if (slot.type === 'winner') groups.add(slot.group);
        else ranks.add(slot.rank);
      }
    }
    expect([...groups].sort()).toEqual('ABCDEFGHIJKLMNOPQ'.split(''));
    expect([...ranks].sort((a, b) => a - b)).toEqual(Array.from({ length: 15 }, (_, i) => i + 1));
  });
});

// ── Simulation ───────────────────────────────────────────────────────────

/** Build a full 17-group × 4-player synthetic tournament. */
function syntheticTournament(distanceFor: (name: string) => number | null) {
  const letters = 'ABCDEFGHIJKLMNOPQ'.split('');
  const players: { name: string; group: string }[] = [];
  const groups = new Map<string, string[]>();
  const matches: WCMatch[] = [];
  const seedCount = 64;

  for (const letter of letters) {
    const group = `Group ${letter}`;
    const members = [1, 2, 3, 4].map((i) => `${letter}${i}`);
    groups.set(group, members);
    for (const m of members) players.push({ name: m, group });
    for (let i = 0; i < members.length; i++) {
      for (let j = i + 1; j < members.length; j++) {
        matches.push({
          date: '',
          round: 'Group',
          group,
          p1: members[i],
          p2: members[j],
          s1: null,
          s2: null,
        });
      }
    }
  }

  const rows = players.map((p) => {
    const d = distanceFor(p.name);
    if (d === null) return null;
    const row = new Float64Array(seedCount);
    row.fill(d);
    return row;
  });

  const input: SimInput = { players, rows, seedCount, matches, groups };
  return { input, players };
}

describe('runTournamentSimulation', () => {
  it('crowns a player who is closest everywhere ~100% of the time', async () => {
    // A1 has 0 km everywhere; everyone else 1000 + noise by name hash.
    const { input } = syntheticTournament((name) => (name === 'A1' ? 0 : 1000 + ((name.charCodeAt(0) * 37 + name.charCodeAt(1) * 11) % 500)));

    const results = await runTournamentSimulation(input, { iterations: 200, rngSeed: 42 });
    const a1 = results.players.find((p) => p.name === 'A1')!;
    expect(a1.pChampion).toBe(1);
    expect(a1.pGroupFirst).toBe(1);
    expect(a1.pAdvance).toBe(1);
    expect(a1.expPoints).toBe(9);
  });

  it('respects pinned real results', async () => {
    const { input } = syntheticTournament((name) => (name === 'A1' ? 0 : 1000));
    // Pin a real group result where the dominant player somehow lost a match.
    const m = input.matches.find((x) => x.p1 === 'A1' && x.p2 === 'A2')!;
    m.s1 = 500;
    m.s2 = 3;
    const results = await runTournamentSimulation(input, { iterations: 100, rngSeed: 7 });
    const a1 = results.players.find((p) => p.name === 'A1')!;
    // A1 wins its remaining 2 matches decisively → 6 pts always. A2–A4 sit at
    // identical distances, so their matches resolve by tie-replay coin flips.
    expect(a1.expPoints).toBe(6);
  });

  it('projects bracket slots that sum to 1 and pin a dominant player', async () => {
    const { input } = syntheticTournament((name) => (name === 'A1' ? 0 : 1000 + ((name.charCodeAt(0) * 37 + name.charCodeAt(1) * 11) % 500)));
    const results = await runTournamentSimulation(input, { iterations: 100, rngSeed: 5 });

    expect(results.bracket.map((r) => r.round)).toEqual(['R32', 'R16', 'QF', 'SF', 'F']);
    expect(results.bracket[0].matches).toHaveLength(16);
    expect(results.bracket[4].matches).toHaveLength(1);

    // Every slot's candidate probabilities sum to 1.
    for (const round of results.bracket) {
      for (const match of round.matches) {
        for (const slot of [match.p1, match.p2]) {
          const sum = slot.reduce((acc, c) => acc + c.p, 0);
          expect(sum).toBeCloseTo(1, 6);
        }
      }
    }

    // A1 wins Group A every time → always occupies R32 match 1, slot 1, and
    // marches to the final's first slot.
    expect(results.bracket[0].matches[0].p1).toEqual([{ name: 'A1', p: 1 }]);
    expect(results.bracket[4].matches[0].p1[0]).toEqual({ name: 'A1', p: 1 });
  });

  it('tracks knockout opponents per round for a dominant player', async () => {
    const { input } = syntheticTournament((name) => (name === 'A1' ? 0 : 1000));
    const results = await runTournamentSimulation(input, { iterations: 50, rngSeed: 11 });
    const path = getKnockoutPath(results, 'A1');

    expect(path.map((p) => p.round)).toEqual(['R32', 'R16', 'QF', 'SF', 'F']);
    // A1 always advances all the way.
    for (const stage of path) {
      expect(stage.reach).toBe(1);
      // Conditional opponent probabilities sum to 1.
      const sum = stage.opponents.reduce((acc, o) => acc + o.p, 0);
      expect(sum).toBeCloseTo(1, 6);
    }
    // Unknown player → empty path.
    expect(getKnockoutPath(results, 'nobody')).toEqual([]);
  });

  it('produces sane probability sums', async () => {
    const { input, players } = syntheticTournament((name) => 200 + ((name.charCodeAt(0) * 131 + name.charCodeAt(1) * 17) % 800));
    const results = await runTournamentSimulation(input, { iterations: 100, rngSeed: 1 });

    const sum = (k: 'pChampion' | 'pGroupFirst' | 'pAdvance') => results.players.reduce((acc, p) => acc + p[k], 0);
    expect(sum('pChampion')).toBeCloseTo(1, 6);
    expect(sum('pGroupFirst')).toBeCloseTo(17, 6);
    expect(sum('pAdvance')).toBeCloseTo(32, 6);
    expect(results.players).toHaveLength(players.length);
  });
});

describe('computeDrawLuckMonteCarlo', () => {
  it('a player dominant in every universe has no draw luck (~50%)', async () => {
    const { input } = syntheticTournament((name) => (name === 'A1' ? 0 : 1000));
    const luck = await computeDrawLuckMonteCarlo(input, {
      redraws: 40,
      itersPerDraw: 20,
      rngSeed: 9,
    });
    const a1 = luck.find((l) => l.name === 'A1')!;
    // A1 wins everything no matter the draw — every redraw ties their actual
    // equity, so the percentile sits at the middle, not a fake extreme.
    expect(a1.actualEquity).toBe(6);
    expect(a1.pct).toBeCloseTo(0.5, 6);
  });

  it('the weakest player never sits in a fake 0.1% tail', async () => {
    // Strict strength ladder: D4 is the worst player in the field. Whatever
    // group they land in, they finish last — the draw can't curse them.
    const ladder = new Map<string, number>();
    const { input } = syntheticTournament((name) => {
      if (!ladder.has(name)) ladder.set(name, 100 + ladder.size * 50);
      return ladder.get(name)!;
    });
    const luck = await computeDrawLuckMonteCarlo(input, {
      redraws: 60,
      itersPerDraw: 15,
      rngSeed: 21,
    });
    const worst = [...ladder.entries()].sort((a, b) => b[1] - a[1])[0][0];
    const w = luck.find((l) => l.name === worst)!;
    // Bottom of the ladder loses everywhere: percentile must be mid-range,
    // not pinned to an extreme by a normality assumption.
    expect(w.pct).toBeGreaterThan(0.2);
    expect(w.pct).toBeLessThan(0.8);
    for (const l of luck) {
      expect(l.pct).toBeGreaterThanOrEqual(0);
      expect(l.pct).toBeLessThanOrEqual(1);
      expect(Number.isFinite(l.actualEquity)).toBe(true);
    }
  });
});

describe('computeMatchupStats', () => {
  it('computes exact win/tie/loss over the seed pool — closer always wins', () => {
    const a = Float64Array.from([0, 0, 100, 50]);
    const b = Float64Array.from([50, 5, 50, 55]);
    const stats = computeMatchupStats(a, b, 4);
    // seed0: a (0<50), seed1: a (0<5 — no draw band), seed2: b, seed3: a (50<55)
    expect(stats.win).toBe(0.75);
    expect(stats.draw).toBe(0);
    expect(stats.loss).toBe(0.25);
  });

  it('counts an exact tie in the tie bucket', () => {
    const a = Float64Array.from([10, 10]);
    const b = Float64Array.from([10, 20]);
    const stats = computeMatchupStats(a, b, 2);
    expect(stats.draw).toBe(0.5);
    expect(stats.win).toBe(0.5);
  });

  it('treats two no-data players as a permanent draw', () => {
    const stats = computeMatchupStats(null, null, 8);
    expect(stats.draw).toBe(1);
  });

  it('no-data always loses to a real row', () => {
    const a = new Float64Array(4).fill(120);
    const stats = computeMatchupStats(a, null, 4);
    expect(stats.win).toBe(1);
  });
});

// ── Name matching ────────────────────────────────────────────────────────

function user(id: string, name: string, pointCount = 100, aliases?: string[]): User {
  return { discord_id: `tracker:${id}`, name, username: name, pointCount, aliases };
}

describe('matchPlayers', () => {
  const users: User[] = [
    user('alder', 'alder42', 900),
    user('brook', 'Brookfield', 500),
    user('sorrel', 'Sorrel', 300),
    user('dunlin', 'Dunlin', 200),
    user('egret', 'Egret', 800, ['EGret-alt']),
  ];

  it('matches exact names case-insensitively', () => {
    const m = matchPlayers(['alder42', 'SORREL'], users, {});
    expect(m.get('alder42')?.sourceId).toBe('tracker:alder');
    expect(m.get('alder42')?.confidence).toBe('exact');
    expect(m.get('SORREL')?.sourceId).toBe('tracker:sorrel');
  });

  it('matches the parenthetical variant', () => {
    const m = matchPlayers(['Brook B (Brookfield)'], users, {});
    expect(m.get('Brook B (Brookfield)')?.sourceId).toBe('tracker:brook');
  });

  it('matches despite punctuation noise', () => {
    const m = matchPlayers(['Dunlin ;I'], users, {});
    expect(m.get('Dunlin ;I')?.sourceId).toBe('tracker:dunlin');
  });

  it('matches non-Latin (Cyrillic) names instead of stripping them to nothing', () => {
    const withCyrillic: User[] = [...users, user('lisa', 'Лиса', 400)];
    const m = matchPlayers(['Лиса'], withCyrillic, {});
    expect(m.get('Лиса')?.sourceId).toBe('tracker:lisa');
    expect(m.get('Лиса')?.confidence).toBe('exact');
  });

  it('returns none for unknown names and respects overrides', () => {
    const m = matchPlayers(['Complete Stranger Nobody', 'alder42'], users, { 'alder42': null, 'Complete Stranger Nobody': 'tracker:egret' });
    expect(m.get('alder42')?.sourceId).toBeNull();
    expect(m.get('alder42')?.confidence).toBe('none');
    expect(m.get('Complete Stranger Nobody')?.sourceId).toBe('tracker:egret');
    expect(m.get('Complete Stranger Nobody')?.confidence).toBe('manual');
  });
});
