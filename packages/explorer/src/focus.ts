// What the Explorer shows when a query comes down to one thing: a round's
// standings, one player's record, two players head to head, or one spot.

import { compareLabel, haversineKm, type Table } from './table';
import type { Selection } from './query';
import type { Places } from './places';

// ── One round ──

export interface Standing {
  person: number;
  /** Their best submission this round. */
  row: number;
  placing: number;
  dist: number;
}

/** Everyone in the round, best submission each, in finishing order. */
export function roundStandings(t: Table, r: number): Standing[] {
  const out: Standing[] = [];
  const seen = new Set<number>();
  // byRound is already in placing, then distance order: the first row per
  // person is their best.
  for (let k = t.roundStart[r]; k < t.roundStart[r + 1]; k++) {
    const row = t.byRound[k];
    const p = t.person[row];
    if (seen.has(p)) continue;
    seen.add(p);
    out.push({ person: p, row, placing: t.placing[row], dist: t.dist[row] });
  }
  return out;
}

/** The rounds before and after this one in its season (-1 at either end). */
export function neighbourRounds(t: Table, r: number): { prev: number; next: number } {
  const R = t.rounds[r];
  const siblings: number[] = [];
  t.rounds.forEach((x, i) => {
    if (x.game === R.game && x.season === R.season) siblings.push(i);
  });
  siblings.sort((a, b) => compareLabel(t.rounds[a].round, t.rounds[b].round));
  const at = siblings.indexOf(r);
  return { prev: at > 0 ? siblings[at - 1] : -1, next: at >= 0 && at < siblings.length - 1 ? siblings[at + 1] : -1 };
}

// ── One player ──

export interface PlayerGame {
  game: number;
  seasons: string[];
  rounds: number;
  wins: number;
}
export interface PlayerProfile {
  person: number;
  submissions: number;
  rounds: number;
  wins: number;
  median: number;
  games: PlayerGame[];
}

export function playerProfile(t: Table, sel: Selection, p: number): PlayerProfile {
  const games = new Map<number, PlayerGame & { seasonSet: Set<string> }>();
  const bests: number[] = [];
  let submissions = 0,
    rounds = 0,
    wins = 0;
  let lastRound = -1,
    best = NaN,
    won = false;
  const closeRound = () => {
    if (lastRound < 0) return;
    rounds++;
    if (won) wins++;
    if (!Number.isNaN(best)) bests.push(best);
    const R = t.rounds[lastRound];
    let g = games.get(R.game);
    if (!g) {
      g = { game: R.game, seasons: [], rounds: 0, wins: 0, seasonSet: new Set() };
      games.set(R.game, g);
    }
    g.rounds++;
    if (won) g.wins++;
    g.seasonSet.add(R.season);
  };
  for (const id of sel.rows) {
    if (t.person[id] !== p) continue;
    const r = t.round[id];
    if (r !== lastRound) {
      closeRound();
      lastRound = r;
      best = NaN;
      won = false;
    }
    submissions++;
    const d = t.dist[id];
    if (!Number.isNaN(d) && !(best <= d)) best = d;
    if (t.placing[id] === 1) won = true;
  }
  closeRound();
  bests.sort((a, b) => a - b);
  const m = bests.length >> 1;
  return {
    person: p,
    submissions,
    rounds,
    wins,
    median: !bests.length ? NaN : bests.length % 2 ? bests[m] : (bests[m - 1] + bests[m]) / 2,
    games: [...games.values()]
      .map((g) => ({ game: g.game, seasons: [...g.seasonSet].sort(compareLabel), rounds: g.rounds, wins: g.wins }))
      .sort((a, b) => b.rounds - a.rounds || b.wins - a.wins),
  };
}

/** Where a player submitted from, per country. */
export interface PlayerCountry {
  /** The country's id in `places`. */
  country: number;
  submissions: number;
  rounds: number;
  /** Different spots (about 10 m apart or more, across all their names). */
  spots: number;
  /** Rounds they won with a submission from here. */
  wins: number;
  /** Their submissions from here, for the map. */
  rows: number[];
}

/** The countries a player submitted from in the selection, most submissions first. The sea and unknown spots are left out. */
export function playerCountries(t: Table, sel: Selection, p: number, places: Places): PlayerCountry[] {
  const by = new Map<number, { rows: number[]; rounds: Set<number>; spots: Set<number>; wins: Set<number> }>();
  for (const id of sel.rows) {
    if (t.person[id] !== p) continue;
    const c = places.loc[t.loc[id]];
    if (c < 0) continue;
    let x = by.get(c);
    if (!x) {
      x = { rows: [], rounds: new Set(), spots: new Set(), wins: new Set() };
      by.set(c, x);
    }
    x.rows.push(id);
    x.rounds.add(t.round[id]);
    // A ~10 m cell: one spot under two of their names lands in one cell.
    x.spots.add(Math.round(t.lat[id] * 1e4) * 4e6 + Math.round(t.lng[id] * 1e4));
    if (t.placing[id] === 1) x.wins.add(t.round[id]);
  }
  return [...by.entries()]
    .map(([country, x]) => ({ country, submissions: x.rows.length, rounds: x.rounds.size, spots: x.spots.size, wins: x.wins.size, rows: x.rows }))
    .sort((a, b) => b.submissions - a.submissions || b.wins - a.wins || compareLabel(places.names[a.country], places.names[b.country]));
}

/** One of a player's rounds: their best submission and how they placed. */
export interface PlayerRound {
  round: number;
  row: number;
  placing: number;
  dist: number;
}

/** A player's rounds in the selection, newest season and round first. */
export function playerRounds(t: Table, sel: Selection, p: number): PlayerRound[] {
  const best = new Map<number, PlayerRound>();
  for (const id of sel.rows) {
    if (t.person[id] !== p) continue;
    const r = t.round[id];
    const cur = best.get(r);
    const d = t.dist[id];
    if (!cur) best.set(r, { round: r, row: id, placing: t.placing[id], dist: d });
    else if (!Number.isNaN(d) && !(cur.dist <= d)) {
      cur.dist = d;
      cur.row = id;
    }
  }
  return [...best.values()].sort((a, b) => {
    const A = t.rounds[a.round],
      B = t.rounds[b.round];
    return compareLabel(t.games[A.game], t.games[B.game]) || compareLabel(B.season, A.season) || compareLabel(B.round, A.round);
  });
}

// ── One submission ──

/** Two of a person's submissions this close are one spot (the index's own merge radius). */
const SAME_SPOT_KM = 0.01;

/** Game, then season, then round. */
export const byRoundOrder = (t: Table) => (a: number, b: number) => {
  const A = t.rounds[t.round[a]],
    B = t.rounds[t.round[b]];
  return compareLabel(t.games[A.game], t.games[B.game]) || compareLabel(A.season, B.season) || compareLabel(A.round, B.round);
};

/**
 * Every round a submission's spot was used in by the same person — across all
 * their names, not just the one marker — one row per round, in game, season
 * and round order. Not narrowed by the query: it's the spot's whole history.
 */
export function usesOf(t: Table, row: number): number[] {
  const p = t.person[row],
    loc = t.loc[row],
    lat = t.lat[row],
    lng = t.lng[row];
  const byRound = new Map<number, number>();
  for (let k = t.personStart[p]; k < t.personStart[p + 1]; k++) {
    const id = t.byPersonRound[k];
    if (t.loc[id] !== loc && haversineKm(lat, lng, t.lat[id], t.lng[id]) > SAME_SPOT_KM) continue;
    if (!byRound.has(t.round[id])) byRound.set(t.round[id], id);
  }
  return [...byRound.values()].sort(byRoundOrder(t));
}

/** Uses grouped per game, the game used most first. */
export function usesByGame(t: Table, rows: number[]): { game: number; rows: number[] }[] {
  const groups = new Map<number, number[]>();
  for (const id of rows) {
    const g = t.rounds[t.round[id]].game;
    const list = groups.get(g);
    if (list) list.push(id);
    else groups.set(g, [id]);
  }
  return [...groups.entries()]
    .map(([game, list]) => ({ game, rows: list }))
    .sort((a, b) => b.rows.length - a.rows.length || compareLabel(t.games[a.game], t.games[b.game]));
}

export interface ReusedSpot {
  /** One submission from the spot. */
  row: number;
  rounds: number;
  games: number;
}

/** A person's spots used in more than one round of the selection, most used first. */
export function reusedSpots(t: Table, sel: Selection, p: number, limit = 5): ReusedSpot[] {
  const byLoc = new Map<number, { row: number; rounds: Set<number>; games: Set<number> }>();
  for (const id of sel.rows) {
    if (t.person[id] !== p) continue;
    const l = t.loc[id];
    let s = byLoc.get(l);
    if (!s) {
      s = { row: id, rounds: new Set(), games: new Set() };
      byLoc.set(l, s);
    }
    s.rounds.add(t.round[id]);
    s.games.add(t.rounds[t.round[id]].game);
  }
  return [...byLoc.values()]
    .filter((s) => s.rounds.size > 1)
    .map((s) => ({ row: s.row, rounds: s.rounds.size, games: s.games.size }))
    .sort((a, b) => b.rounds - a.rounds || b.games - a.games)
    .slice(0, limit);
}

// ── Two players ──

export interface Duel {
  round: number;
  a: { placing: number; dist: number };
  b: { placing: number; dist: number };
  /** 'a' or 'b' was closer (or placed higher); 'tie' when equal; null when there's nothing to compare. */
  winner: 'a' | 'b' | 'tie' | null;
}
export interface HeadToHead {
  together: number;
  aAhead: number;
  bAhead: number;
  ties: number;
  duels: Duel[];
}

export function headToHead(t: Table, sel: Selection, a: number, b: number): HeadToHead {
  const mine = (p: number) => {
    const m = new Map<number, { placing: number; dist: number }>();
    for (const id of sel.rows) {
      if (t.person[id] !== p) continue;
      const r = t.round[id];
      const cur = m.get(r);
      const d = t.dist[id];
      if (!cur) m.set(r, { placing: t.placing[id], dist: d });
      else if (!Number.isNaN(d) && !(cur.dist <= d)) cur.dist = d;
    }
    return m;
  };
  const A = mine(a),
    B = mine(b);
  const duels: Duel[] = [];
  let aAhead = 0,
    bAhead = 0,
    ties = 0;
  for (const [r, x] of A) {
    const y = B.get(r);
    if (!y) continue;
    let winner: Duel['winner'] = null;
    if (!Number.isNaN(x.placing) && !Number.isNaN(y.placing) && x.placing !== y.placing) winner = x.placing < y.placing ? 'a' : 'b';
    else if (!Number.isNaN(x.dist) && !Number.isNaN(y.dist)) winner = x.dist < y.dist ? 'a' : x.dist > y.dist ? 'b' : 'tie';
    else if (!Number.isNaN(x.placing) && x.placing === y.placing) winner = 'tie';
    if (winner === 'a') aAhead++;
    else if (winner === 'b') bAhead++;
    else if (winner === 'tie') ties++;
    duels.push({ round: r, a: x, b: y, winner });
  }
  duels.sort((p, q) => {
    const P = t.rounds[p.round],
      Q = t.rounds[q.round];
    return compareLabel(t.games[P.game], t.games[Q.game]) || compareLabel(Q.season, P.season) || compareLabel(Q.round, P.round);
  });
  return { together: duels.length, aAhead, bAhead, ties, duels };
}

// ── One spot ──

export interface SpotSummary {
  /** Rounds whose target is within the radius, nearest first. */
  rounds: { round: number; km: number }[];
  submissions: number;
  players: number;
  /** Who submitted here most. */
  top: { person: number; submissions: number }[];
}

export function spotSummary(t: Table, sel: Selection, centre: { lat: number; lng: number }, km: number): SpotSummary {
  const rounds: SpotSummary['rounds'] = [];
  for (let r = 0; r < t.rounds.length; r++) {
    const a = t.rounds[r].target;
    if (!a) continue;
    const d = haversineKm(centre.lat, centre.lng, a.lat, a.lng);
    if (d <= km) rounds.push({ round: r, km: d });
  }
  rounds.sort((x, y) => x.km - y.km);
  const counts = new Map<number, number>();
  for (const id of sel.rows) counts.set(t.person[id], (counts.get(t.person[id]) ?? 0) + 1);
  return {
    rounds,
    submissions: sel.rows.length,
    players: counts.size,
    top: [...counts.entries()]
      .map(([person, submissions]) => ({ person, submissions }))
      .sort((x, y) => y.submissions - x.submissions)
      .slice(0, 5),
  };
}
