import { describe, it, expect } from 'vitest';
import {
  competitorKey,
  resolveMatch,
  resolvePairings,
  matchLosers,
  pointsByKey,
  bracketSlots,
  bracketChampion,
  bracketTotalRounds,
  pairingsForNextRound,
  pairingTotalRounds,
  groupTotalRounds,
  swissStandings,
  groupStandings,
} from './formats';
import type { CompetitionFormat, HostLeaderboardRow, HostRound, HostTeam, RoundMatch } from './types';

const K = (n: string) => competitorKey([n]);

function row(name: string, points: number, rank: number): HostLeaderboardRow {
  return {
    name,
    players: [name],
    playerIds: [name],
    coord: { lat: 0, lng: 0 },
    sourceCoords: [],
    distanceKm: rank,
    rank,
    points,
    breakdown: [],
    imageUrls: [],
  };
}
function matchRound(index: number, matches: RoundMatch[]): HostRound {
  return { id: `r${index}`, index, status: 'locked', snapshot: {} as HostRound['snapshot'], outcome: { rows: [], eliminated: [], summary: '', matches } };
}
function soloTeams(...names: string[]): HostTeam[] {
  return names.map((n) => ({ id: n, name: n, memberIds: [n] }));
}
const TEAMS4 = soloTeams('A', 'B', 'C', 'D');
const SEEDS4 = ['A', 'B', 'C', 'D'].map(K);

const pairKey = (m: RoundMatch) => (m.b === null ? `${m.a}|bye` : [m.a, m.b].sort().join('|'));
const pairSet = (ms: RoundMatch[]) => new Set(ms.map(pairKey));

// ─── Match resolution ────────────────────────────────────────

describe('resolveMatch', () => {
  const pts = new Map([
    [K('A'), 100],
    [K('B'), 80],
  ]);
  const rks = new Map([
    [K('A'), 1],
    [K('B'), 2],
  ]);
  it('higher points wins', () => {
    expect(resolveMatch(K('A'), K('B'), pts, rks)).toBe(K('A'));
  });
  it('a bye auto-advances', () => {
    expect(resolveMatch(K('A'), null, pts, rks)).toBe(K('A'));
  });
  it('a no-show loses to a submitter', () => {
    expect(resolveMatch(K('A'), K('Z'), pts, rks)).toBe(K('A'));
    expect(resolveMatch(K('Z'), K('A'), pts, rks)).toBe(K('A'));
  });
  it('ties break on rank', () => {
    const p = new Map([
      [K('A'), 50],
      [K('B'), 50],
    ]);
    expect(resolveMatch(K('A'), K('B'), p, rks)).toBe(K('A')); // A has better rank
  });
  it('neither submitting is a no-contest', () => {
    expect(resolveMatch(K('A'), K('B'), new Map(), new Map())).toBeNull();
  });
});

describe('resolvePairings + matchLosers', () => {
  it('fills winners and reports losers', () => {
    const rows = [row('A', 100, 1), row('B', 50, 2), row('C', 90, 1), row('D', 40, 2)];
    const resolved = resolvePairings(
      [
        { a: K('A'), b: K('D'), winner: null },
        { a: K('B'), b: K('C'), winner: null },
      ],
      rows,
    );
    expect(resolved[0].winner).toBe(K('A'));
    expect(resolved[1].winner).toBe(K('C'));
    expect(matchLosers(resolved).sort()).toEqual([K('B'), K('D')].sort());
  });
});

// ─── Single elimination ──────────────────────────────────────

describe('single-elimination bracket', () => {
  const fmt: CompetitionFormat = { mode: 'tournament', bracket: 'single', seeds: SEEDS4 };

  it('seeds 1-vs-4, 2-vs-3 in round 1', () => {
    const slots = bracketSlots(SEEDS4);
    expect(slots).toEqual([K('A'), K('D'), K('B'), K('C')]);
    const r1 = pairingsForNextRound([], fmt, TEAMS4, 'individual');
    expect(pairSet(r1)).toEqual(new Set([`${K('A')}|${K('D')}`, `${K('B')}|${K('C')}`].map((s) => s.split('|').sort().join('|'))));
  });

  it('advances winners and crowns a champion', () => {
    const r1 = matchRound(1, [
      { a: K('A'), b: K('D'), winner: K('A') },
      { a: K('B'), b: K('C'), winner: K('B') },
    ]);
    const r2 = pairingsForNextRound([r1], fmt, TEAMS4, 'individual');
    expect(pairSet(r2)).toEqual(new Set([[K('A'), K('B')].sort().join('|')]));
    expect(bracketChampion(SEEDS4, [r1])).toBeNull();

    const final = matchRound(2, [{ a: K('A'), b: K('B'), winner: K('A') }]);
    expect(bracketChampion(SEEDS4, [r1, final])).toBe(K('A'));
    expect(pairingsForNextRound([r1, final], fmt, TEAMS4, 'individual')).toEqual([]); // done
  });

  it('gives top seeds byes when not a power of two', () => {
    const seeds5 = ['A', 'B', 'C', 'D', 'E'].map(K);
    const teams5 = soloTeams('A', 'B', 'C', 'D', 'E');
    const r1 = pairingsForNextRound([], { mode: 'tournament', bracket: 'single', seeds: seeds5 }, teams5, 'individual');
    const byes = r1.filter((m) => m.b === null);
    const real = r1.filter((m) => m.b !== null);
    expect(byes.length).toBe(3);
    expect(real.length).toBe(1);
    expect(pairKey(real[0])).toBe([K('D'), K('E')].sort().join('|'));
    expect(bracketTotalRounds(5)).toBe(3);
  });
});

// ─── Swiss ───────────────────────────────────────────────────

describe('swiss', () => {
  const fmt: CompetitionFormat = { mode: 'swiss', seeds: SEEDS4, swissRounds: 3 };

  it('round 1 pairs by seed', () => {
    const r1 = pairingsForNextRound([], fmt, TEAMS4, 'individual');
    expect(pairSet(r1)).toEqual(new Set([[K('A'), K('B')].sort().join('|'), [K('C'), K('D')].sort().join('|')]));
  });

  it('round 2 pairs by record and avoids rematches', () => {
    const r1 = matchRound(1, [
      { a: K('A'), b: K('B'), winner: K('A') },
      { a: K('C'), b: K('D'), winner: K('C') },
    ]);
    const r2 = pairingsForNextRound([r1], fmt, TEAMS4, 'individual');
    // Winners A,C (1-0) play each other; losers B,D (0-1) play each other.
    expect(pairSet(r2)).toEqual(new Set([[K('A'), K('C')].sort().join('|'), [K('B'), K('D')].sort().join('|')]));
  });

  it('gives a bye when the field is odd', () => {
    const teams3 = soloTeams('A', 'B', 'C');
    const r1 = pairingsForNextRound([], { mode: 'swiss', seeds: ['A', 'B', 'C'].map(K), swissRounds: 3 }, teams3, 'individual');
    expect(r1.filter((m) => m.b === null).length).toBe(1);
    expect(r1.filter((m) => m.b !== null).length).toBe(1);
  });

  it('builds a W-L standings table', () => {
    const r1 = matchRound(1, [
      { a: K('A'), b: K('B'), winner: K('A') },
      { a: K('C'), b: K('D'), winner: K('C') },
    ]);
    const st = swissStandings(fmt, [r1], TEAMS4, 'individual');
    expect(st.kind).toBe('swiss');
    expect(st.rows[0].wins).toBe(1);
    expect(st.rows.find((r) => r.key === K('B'))!.losses).toBe(1);
    expect(st.roundsPlayed).toBe(1);
    expect(st.totalRounds).toBe(3);
  });
});

// ─── Group stage (intra-team round-robin) ────────────────────

describe('group stage', () => {
  const oneTeam: HostTeam[] = [{ id: 't', name: 'Team', memberIds: ['A', 'B', 'C', 'D'] }];
  const fmt: CompetitionFormat = { mode: 'group' };

  it('schedules a full intra-team round-robin', () => {
    expect(groupTotalRounds(oneTeam)).toBe(3);
    const seen = new Set<string>();
    let prior: HostRound[] = [];
    for (let r = 0; r < 3; r++) {
      const pairs = pairingsForNextRound(prior, fmt, oneTeam, 'individual');
      pairs.forEach((m) => {
        m.group && expect(m.group).toBe('Team');
        seen.add(pairKey(m));
      });
      prior = [
        ...prior,
        matchRound(
          r + 1,
          pairs.map((m) => ({ ...m, winner: m.a })),
        ),
      ];
    }
    // All 6 unordered pairs of {A,B,C,D} played exactly once.
    const allPairs = ['A|B', 'A|C', 'A|D', 'B|C', 'B|D', 'C|D'].map((p) => p.split('|').map(K).sort().join('|'));
    expect(seen).toEqual(new Set(allPairs));
  });

  it('builds per-group standings from results', () => {
    const r1 = matchRound(1, [
      { a: K('A'), b: K('D'), winner: K('A'), group: 'Team' },
      { a: K('B'), b: K('C'), winner: K('B'), group: 'Team' },
    ]);
    const st = groupStandings([r1], oneTeam);
    expect(st.kind).toBe('group');
    expect(st.groups[0].group).toBe('Team');
    expect(st.groups[0].rows[0].wins).toBe(1); // A or B on top
    expect(pairingTotalRounds(fmt, oneTeam, 'individual')).toBe(3);
  });
});

describe('pointsByKey', () => {
  it('keys leaderboard rows by competitor', () => {
    const m = pointsByKey([row('A', 100, 1)]);
    expect(m.get(K('A'))).toBe(100);
  });
});
