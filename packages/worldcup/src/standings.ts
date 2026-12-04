// Group tables, wildcard ranking and bracket seeding — the official rules:
//   • closer to the target wins, every match has a winner → 3 pts
//     (an exact distance tie is theoretical; simulations replay it)
//   • table order: points desc → head-to-head (2-way tie) / mini-table (3+ way)
//     → lowest cumulative distance
//   • 17 group winners + top 15 runners-up (points desc, distance asc) reach
//     the Round of 32, paired by a fixed seeding template.

export interface MatchScore {
  p1: string;
  p2: string;
  s1: number;
  s2: number;
}

export interface TableRow {
  name: string;
  group: string;
  played: number;
  wins: number;
  draws: number;
  losses: number;
  points: number;
  distance: number;
}

/**
 * Closer wins, full stop. 'draw' only for an exact distance tie — measure-zero
 * with real guesses, kept as a safe fallback (1 pt each in the table math).
 */
export function matchOutcome(s1: number, s2: number): 'p1' | 'p2' | 'draw' {
  if (s1 === s2) return 'draw';
  return s1 < s2 ? 'p1' : 'p2';
}

export function buildGroupTable(group: string, members: string[], results: MatchScore[]): TableRow[] {
  const rows = new Map<string, TableRow>();
  for (const name of members) {
    rows.set(name, {
      name,
      group,
      played: 0,
      wins: 0,
      draws: 0,
      losses: 0,
      points: 0,
      distance: 0,
    });
  }

  for (const m of results) {
    const r1 = rows.get(m.p1);
    const r2 = rows.get(m.p2);
    if (!r1 || !r2) continue;
    r1.played++;
    r2.played++;
    r1.distance += m.s1;
    r2.distance += m.s2;
    const outcome = matchOutcome(m.s1, m.s2);
    if (outcome === 'draw') {
      r1.draws++;
      r2.draws++;
      r1.points += 1;
      r2.points += 1;
    } else if (outcome === 'p1') {
      r1.wins++;
      r2.losses++;
      r1.points += 3;
    } else {
      r2.wins++;
      r1.losses++;
      r2.points += 3;
    }
  }

  return sortGroupTable([...rows.values()], results);
}

/** Decisive head-to-head winner between two names, or null. */
function headToHeadWinner(a: string, b: string, results: MatchScore[]): string | null {
  for (const m of results) {
    const isPair = (m.p1 === a && m.p2 === b) || (m.p1 === b && m.p2 === a);
    if (!isPair) continue;
    const outcome = matchOutcome(m.s1, m.s2);
    if (outcome === 'draw') return null;
    return outcome === 'p1' ? m.p1 : m.p2;
  }
  return null;
}

/** Points from matches played only among the tied players. */
function miniTablePoints(tied: Set<string>, results: MatchScore[]): Map<string, number> {
  const pts = new Map<string, number>();
  for (const name of tied) pts.set(name, 0);
  for (const m of results) {
    if (!tied.has(m.p1) || !tied.has(m.p2)) continue;
    const outcome = matchOutcome(m.s1, m.s2);
    if (outcome === 'draw') {
      pts.set(m.p1, pts.get(m.p1)! + 1);
      pts.set(m.p2, pts.get(m.p2)! + 1);
    } else {
      const winner = outcome === 'p1' ? m.p1 : m.p2;
      pts.set(winner, pts.get(winner)! + 3);
    }
  }
  return pts;
}

export function sortGroupTable(rows: TableRow[], results: MatchScore[]): TableRow[] {
  const byDistance = (a: TableRow, b: TableRow) => a.distance - b.distance || a.name.localeCompare(b.name);

  const sorted = [...rows].sort((a, b) => b.points - a.points || byDistance(a, b));

  // Resolve each block of equal points with the proper tiebreaker.
  const out: TableRow[] = [];
  let i = 0;
  while (i < sorted.length) {
    let j = i + 1;
    while (j < sorted.length && sorted[j].points === sorted[i].points) j++;
    const block = sorted.slice(i, j);

    if (block.length === 2) {
      const winner = headToHeadWinner(block[0].name, block[1].name, results);
      if (winner === block[1].name) block.reverse();
      // head-to-head draw/unplayed → keep distance order from the initial sort
    } else if (block.length > 2) {
      const mini = miniTablePoints(new Set(block.map((r) => r.name)), results);
      block.sort((a, b) => (mini.get(b.name) ?? 0) - (mini.get(a.name) ?? 0) || byDistance(a, b));
    }

    out.push(...block);
    i = j;
  }
  return out;
}

/** Runner-up wildcard ranking: points desc, then lowest cumulative distance. */
export function rankRunnersUp(seconds: TableRow[]): TableRow[] {
  return [...seconds].sort((a, b) => b.points - a.points || a.distance - b.distance || a.name.localeCompare(b.name));
}

export const WILDCARD_SPOTS = 15;

export type R32Slot = { type: 'winner'; group: string } | { type: 'runnerUp'; rank: number };

/** Fixed Round-of-32 seeding template from the official dashboard. */
export const R32_TEMPLATE: { p1: R32Slot; p2: R32Slot }[] = [
  { p1: { type: 'winner', group: 'A' }, p2: { type: 'runnerUp', rank: 14 } },
  { p1: { type: 'winner', group: 'B' }, p2: { type: 'runnerUp', rank: 1 } },
  { p1: { type: 'winner', group: 'C' }, p2: { type: 'runnerUp', rank: 9 } },
  { p1: { type: 'winner', group: 'D' }, p2: { type: 'runnerUp', rank: 6 } },
  { p1: { type: 'winner', group: 'E' }, p2: { type: 'runnerUp', rank: 13 } },
  { p1: { type: 'winner', group: 'F' }, p2: { type: 'runnerUp', rank: 2 } },
  { p1: { type: 'winner', group: 'G' }, p2: { type: 'runnerUp', rank: 10 } },
  { p1: { type: 'winner', group: 'H' }, p2: { type: 'runnerUp', rank: 5 } },
  { p1: { type: 'winner', group: 'I' }, p2: { type: 'runnerUp', rank: 12 } },
  { p1: { type: 'winner', group: 'J' }, p2: { type: 'runnerUp', rank: 3 } },
  { p1: { type: 'winner', group: 'K' }, p2: { type: 'runnerUp', rank: 11 } },
  { p1: { type: 'winner', group: 'L' }, p2: { type: 'runnerUp', rank: 4 } },
  { p1: { type: 'winner', group: 'M' }, p2: { type: 'runnerUp', rank: 8 } },
  { p1: { type: 'winner', group: 'N' }, p2: { type: 'runnerUp', rank: 7 } },
  { p1: { type: 'winner', group: 'O' }, p2: { type: 'runnerUp', rank: 15 } },
  { p1: { type: 'winner', group: 'P' }, p2: { type: 'winner', group: 'Q' } },
];
