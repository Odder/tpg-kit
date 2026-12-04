// The Explorer's query: who, which games, where. Each part narrows the same
// table, and an empty part means "any". The result is a selection of rows plus
// the filters it was made from.

import { haversineKm, type Table } from './table';
import type { Places } from './places';

/**
 * A slice of the games tree. Each field narrows: just `server` is every game
 * on it, `game` + `season` one season, all four one round. Names, not ids, so
 * a link survives a re-import.
 */
export interface GameRef {
  server?: string;
  game?: string;
  season?: string;
  round?: string;
}

/** Submissions made inside it. */
export type Area =
  | { kind: 'country'; code: string }
  | { kind: 'circle'; lat: number; lng: number; km: number }
  | { kind: 'view'; west: number; south: number; east: number; north: number };

export interface Query {
  /** Person keys (canonical handles). */
  players: string[];
  /** Any of these (OR). */
  games: GameRef[];
  area: Area | null;
}

export const EMPTY_QUERY: Query = { players: [], games: [], area: null };

export const isEmptyQuery = (q: Query) => !q.players.length && !q.games.length && !q.area;

export function refMatches(t: Table, r: number, ref: GameRef): boolean {
  const R = t.rounds[r];
  if (ref.server !== undefined && (t.servers[R.server] ?? '') !== ref.server) return false;
  if (ref.game !== undefined && t.games[R.game] !== ref.game) return false;
  if (ref.season !== undefined && R.season !== ref.season) return false;
  if (ref.round !== undefined && R.round !== ref.round) return false;
  return true;
}

/** Is this spot in the area? `country` is the spot's country id (-1 for none). */
export function inArea(area: Area, lat: number, lng: number, country: number, places: Places | null): boolean {
  switch (area.kind) {
    case 'country':
      return !!places && country >= 0 && places.codes[country] === area.code;
    case 'circle':
      return haversineKm(lat, lng, area.lat, area.lng) <= area.km;
    case 'view': {
      if (lat < area.south || lat > area.north) return false;
      // A view across the antimeridian has west > east.
      return area.west <= area.east ? lng >= area.west && lng <= area.east : lng >= area.west || lng <= area.east;
    }
  }
}

export interface Selection {
  query: Query;
  /** Matching rows, in person-then-round order. */
  rows: Uint32Array;
  /** The area needs countries that haven't been worked out yet. */
  waiting: boolean;
  persons: number;
  rounds: number;
  /** The rounds the rows fall in. */
  hitRounds: Uint32Array;
  /** The one round the query names, or -1. */
  round: number;
}

export function select(t: Table, q: Query, places: Places | null): Selection {
  let personFilter: Uint8Array | null = null;
  if (q.players.length) {
    personFilter = new Uint8Array(t.persons.length);
    for (const key of q.players) {
      const p = t.personByKey.get(key);
      if (p !== undefined) personFilter[p] = 1;
    }
  }

  let roundFilter: Uint8Array | null = null;
  let named = 0,
    only = -1;
  if (q.games.length) {
    roundFilter = new Uint8Array(t.rounds.length);
    for (let r = 0; r < t.rounds.length; r++) {
      if (q.games.some((ref) => refMatches(t, r, ref))) {
        roundFilter[r] = 1;
        named++;
        only = r;
      }
    }
  }

  const waiting = q.area?.kind === 'country' && !places;
  let locFilter: Uint8Array | null = null;
  if (q.area) {
    const area = q.area;
    locFilter = new Uint8Array(t.nLoc);
    for (let l = 0; l < t.nLoc; l++) {
      if (inArea(area, t.locLat[l], t.locLng[l], places?.loc[l] ?? -1, places)) locFilter[l] = 1;
    }
  }

  const out: number[] = [];
  const hit: number[] = [];
  const seenRound = new Uint8Array(t.rounds.length);
  let persons = 0,
    lastPerson = -1;
  for (let k = 0; k < t.n; k++) {
    const row = t.byPersonRound[k];
    const p = t.person[row];
    if (personFilter && !personFilter[p]) continue;
    const r = t.round[row];
    if (roundFilter && !roundFilter[r]) continue;
    if (locFilter && !locFilter[t.loc[row]]) continue;
    out.push(row);
    if (p !== lastPerson) {
      persons++;
      lastPerson = p;
    }
    if (!seenRound[r]) {
      seenRound[r] = 1;
      hit.push(r);
    }
  }

  return {
    query: q,
    rows: Uint32Array.from(out),
    waiting,
    persons,
    rounds: hit.length,
    hitRounds: Uint32Array.from(hit),
    round: named === 1 ? only : -1,
  };
}

/**
 * One level up from a query: a round goes back to its season, a season to its
 * game; then the area, then the last player, then the last game go.
 */
export function upQuery(q: Query): Query | null {
  if (isEmptyQuery(q)) return null;
  const strip = (field: 'round' | 'season'): Query | null => {
    const i = q.games.findIndex((r) => r[field] !== undefined);
    if (i < 0) return null;
    const games = q.games.map((r, k) => {
      if (k !== i) return r;
      const next = { ...r };
      delete next[field];
      if (field === 'season') delete next.round;
      return next;
    });
    return { ...q, games };
  };
  return (
    strip('round') ??
    strip('season') ??
    (q.area ? { ...q, area: null } : null) ??
    (q.players.length ? { ...q, players: q.players.slice(0, -1) } : null) ?? { ...q, games: q.games.slice(0, -1) }
  );
}
