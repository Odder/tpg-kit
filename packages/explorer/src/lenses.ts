// The three ways the Explorer lists a selection: by player, by game (a
// game › season › round tree) and by place. Each is one pass over the
// selection's rows, which come in person-then-round order — so "distinct
// people" anywhere is just "a new person since the last one counted here".

import { compareLabel, type Table } from './table';
import type { Selection } from './query';
import type { Places } from './places';

// ── Players ──

export interface PlayerRow {
  person: number;
  submissions: number;
  rounds: number;
  /** Rounds they placed first in (the round's own result, not the filtered slice). */
  wins: number;
  /** Median of their per-round best distance, NaN when no round is scored. */
  median: number;
}

export type PlayerSort = 'wins' | 'rounds' | 'submissions' | 'median';

function median(xs: number[]): number {
  if (!xs.length) return NaN;
  xs.sort((a, b) => a - b);
  const m = xs.length >> 1;
  return xs.length % 2 ? xs[m] : (xs[m - 1] + xs[m]) / 2;
}

export function playersLens(t: Table, sel: Selection, sort: PlayerSort = 'wins'): PlayerRow[] {
  const out: PlayerRow[] = [];
  const rows = sel.rows;
  let k = 0;
  while (k < rows.length) {
    const p = t.person[rows[k]];
    const row: PlayerRow = { person: p, submissions: 0, rounds: 0, wins: 0, median: NaN };
    const bests: number[] = [];
    while (k < rows.length && t.person[rows[k]] === p) {
      const r = t.round[rows[k]];
      let best = NaN,
        won = false;
      while (k < rows.length && t.person[rows[k]] === p && t.round[rows[k]] === r) {
        const id = rows[k];
        row.submissions++;
        const d = t.dist[id];
        if (!Number.isNaN(d) && !(best <= d)) best = d;
        if (t.placing[id] === 1) won = true;
        k++;
      }
      row.rounds++;
      if (won) row.wins++;
      if (!Number.isNaN(best)) bests.push(best);
    }
    row.median = median(bests);
    out.push(row);
  }
  return sortPlayers(t, out, sort);
}

export function sortPlayers(t: Table, rows: PlayerRow[], sort: PlayerSort): PlayerRow[] {
  const name = (r: PlayerRow) => t.persons[r.person].name;
  const med = (r: PlayerRow) => (Number.isNaN(r.median) ? Infinity : r.median);
  const by: Record<PlayerSort, (a: PlayerRow, b: PlayerRow) => number> = {
    wins: (a, b) => b.wins - a.wins || b.rounds - a.rounds || b.submissions - a.submissions,
    rounds: (a, b) => b.rounds - a.rounds || b.wins - a.wins || b.submissions - a.submissions,
    submissions: (a, b) => b.submissions - a.submissions || b.rounds - a.rounds,
    median: (a, b) => med(a) - med(b) || b.rounds - a.rounds,
  };
  return rows.sort((a, b) => by[sort](a, b) || compareLabel(name(a), name(b)));
}

// ── Games ──

export interface RoundRow {
  round: number;
  submissions: number;
  players: number;
}
export interface SeasonRow {
  season: string;
  rounds: RoundRow[];
  submissions: number;
  players: number;
}
export interface GameRow {
  game: number;
  /** Where most of its submissions came from, -1 when unknown. */
  server: number;
  seasons: SeasonRow[];
  rounds: number;
  submissions: number;
  players: number;
}

export function gamesLens(t: Table, sel: Selection): GameRow[] {
  type G = GameRow & { lastPerson: number; serverVotes: Map<number, number> };
  type S = SeasonRow & { lastPerson: number };
  type Rr = RoundRow & { lastPerson: number };
  const games = new Map<number, G>();
  const seasons: (S | undefined)[] = new Array(t.seasons.length);
  const rounds: (Rr | undefined)[] = new Array(t.rounds.length);

  for (const id of sel.rows) {
    const p = t.person[id];
    const r = t.round[id];
    const R = t.rounds[r];

    let g = games.get(R.game);
    if (!g) {
      g = { game: R.game, server: -1, seasons: [], rounds: 0, submissions: 0, players: 0, lastPerson: -1, serverVotes: new Map() };
      games.set(R.game, g);
    }
    const sid = t.seasonOf[r];
    let s = seasons[sid];
    if (!s) {
      s = { season: R.season, rounds: [], submissions: 0, players: 0, lastPerson: -1 };
      seasons[sid] = s;
      g.seasons.push(s);
    }
    let rr = rounds[r];
    if (!rr) {
      rr = { round: r, submissions: 0, players: 0, lastPerson: -1 };
      rounds[r] = rr;
      s.rounds.push(rr);
      g.rounds++;
      g.serverVotes.set(R.server, (g.serverVotes.get(R.server) ?? 0) + 1);
    }
    g.submissions++;
    s.submissions++;
    rr.submissions++;
    if (g.lastPerson !== p) {
      g.players++;
      g.lastPerson = p;
    }
    if (s.lastPerson !== p) {
      s.players++;
      s.lastPerson = p;
    }
    if (rr.lastPerson !== p) {
      rr.players++;
      rr.lastPerson = p;
    }
  }

  const out: GameRow[] = [];
  for (const g of games.values()) {
    let top = 0;
    for (const [srv, v] of g.serverVotes)
      if (v > top) {
        top = v;
        g.server = srv;
      }
    g.seasons.sort((a, b) => compareLabel(b.season, a.season));
    for (const s of g.seasons) s.rounds.sort((a, b) => compareLabel(t.rounds[a.round].round, t.rounds[b.round].round));
    out.push({ game: g.game, server: g.server, seasons: g.seasons.map(strip), rounds: g.rounds, submissions: g.submissions, players: g.players });
  }
  return out.sort((a, b) => b.rounds - a.rounds || compareLabel(t.games[a.game], t.games[b.game]));
}

/** Drop the counting bookkeeping. */
function strip(s: SeasonRow): SeasonRow {
  return {
    season: s.season,
    submissions: s.submissions,
    players: s.players,
    rounds: s.rounds.map((r) => ({ round: r.round, submissions: r.submissions, players: r.players })),
  };
}

// ── Places ──

export interface PlaceRow {
  /** Country id in `places.codes`, -1 for the sea and unknown spots. */
  country: number;
  submissions: number;
  players: number;
}

export function placesLens(t: Table, sel: Selection, places: Places): PlaceRow[] {
  const size = places.codes.length + 1; // last slot: no country
  const slot = (c: number) => (c < 0 ? size - 1 : c);
  const submissions = new Uint32Array(size),
    players = new Uint32Array(size);
  const lastPerson = new Int32Array(size).fill(-1);
  for (const id of sel.rows) {
    const c = slot(places.loc[t.loc[id]]);
    submissions[c]++;
    const p = t.person[id];
    if (lastPerson[c] !== p) {
      players[c]++;
      lastPerson[c] = p;
    }
  }
  const out: PlaceRow[] = [];
  for (let c = 0; c < size; c++) {
    if (!submissions[c]) continue;
    out.push({ country: c === size - 1 ? -1 : c, submissions: submissions[c], players: players[c] });
  }
  return out.sort((a, b) => b.submissions - a.submissions || b.players - a.players);
}
