// The Explorer's one table: every submission in the tracker index as a row, with
// who made it, in which round, where, its recorded placing and its distance to
// the round's target. Built once per index (+ alias map) from data the import
// already stored, in typed arrays, so every query after that is a plain scan.
//
// Pure: no app imports, no DOM. Countries come later (./places.ts) because the
// boundary lookup is async.

import type { AliasMap, PlayerIndex } from '@tpg-kit/tracker';

export interface Person {
  /** Canonical handle of the alias group (the tracker's person key). */
  key: string;
  name: string;
  /** Every indexed handle that folds into this person. */
  handles: string[];
}

export interface Round {
  game: number;
  season: string;
  round: string;
  /** The server most of its submissions came from, -1 when none did. */
  server: number;
  /** Where the round was. */
  target: { lat: number; lng: number } | null;
  /** Distinct target spots on file (0 = none; more than one = decoys). */
  targetCount: number;
  host: string;
  /** Distances mean something: exactly one target spot on file. */
  scored: boolean;
  /** Some submission carries a recorded placing. Used only when the round isn't scored. */
  ranked: boolean;
  /** People who submitted. */
  players: number;
  submissions: number;
  /** Who placed first (-1 when nobody's placing is known), and their distance. */
  winner: number;
  winDist: number;
}

export interface Table {
  games: string[];
  servers: string[];
  persons: Person[];
  rounds: Round[];
  /** Rows (submissions). */
  n: number;
  lat: Float64Array;
  lng: Float64Array;
  person: Uint32Array;
  round: Uint32Array;
  server: Int16Array;
  /** The merged map location the submission sits on. */
  loc: Uint32Array;
  /** Recorded placing ("20-22" reads as 20), NaN when the map has none. Often
   *  just the map's listing order — see `placing`. */
  rank: Float32Array;
  /** Km to the round's target, NaN when the round isn't scored. */
  dist: Float32Array;
  /** This person's placing in this round: by distance when the round has one
   *  target, else as recorded; NaN when unknown. */
  placing: Float32Array;
  /** Locations: one per merged map marker (per handle, as the index has them). */
  nLoc: number;
  locLat: Float64Array;
  locLng: Float64Array;
  locPerson: Uint32Array;
  personByKey: Map<string, number>;
  /** Any indexed handle → its person. */
  personOfHandle: Map<string, number>;
  roundByKey: Map<string, number>;
  /** Every game season, and which one each round belongs to. */
  seasons: { game: number; season: string }[];
  seasonOf: Uint32Array;
  /** Row ids sorted by person, then round: one pass counts distinct rounds per person. */
  byPersonRound: Uint32Array;
  /** `byPersonRound` offsets per person (length persons + 1). */
  personStart: Uint32Array;
  /** Row ids sorted by round, then placing, then distance. */
  byRound: Uint32Array;
  /** `byRound` offsets per round (length rounds + 1). */
  roundStart: Uint32Array;
}

export const roundKey = (game: number, season: string, round: string) => `${game}|${season}|${round}`;

const R_KM = 6371;
const toRad = Math.PI / 180;
export function haversineKm(aLat: number, aLng: number, bLat: number, bLng: number): number {
  const dLat = (bLat - aLat) * toRad;
  const dLng = (bLng - aLng) * toRad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(aLat * toRad) * Math.cos(bLat * toRad) * Math.sin(dLng / 2) ** 2;
  return 2 * R_KM * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** "1" → 1, "20-22" → 20, "" → NaN. */
export function parseRank(raw: string | undefined): number {
  const m = raw?.match(/^\s*(\d+)/);
  return m ? Number(m[1]) : NaN;
}

/** The smaller of two values where NaN means "unknown", not "smallest". */
const minKnown = (a: number, b: number) => (Number.isNaN(a) ? b : Number.isNaN(b) ? a : Math.min(a, b));

// One collator: localeCompare builds a fresh one per call, and sorting
// thousands of labels with it showed up in profiles.
const collator = new Intl.Collator(undefined, { numeric: true });
export const compareLabel = (a: string, b: string) => collator.compare(a, b);

export function buildTable(index: PlayerIndex, aliases: AliasMap): Table {
  // ── People: one per alias group ──
  const canonicalOf = new Map<string, string>();
  for (const [canonical, list] of Object.entries(aliases ?? {})) {
    canonicalOf.set(canonical, canonical);
    for (const a of list) canonicalOf.set(a, canonical);
  }
  const displayOf = new Map(index.users.map((u) => [u.h, u.d]));
  const persons: Person[] = [];
  const personByKey = new Map<string, number>();
  const personOfUser = new Uint32Array(index.users.length);
  const personOfHandle = new Map<string, number>();
  index.users.forEach((u, i) => {
    const key = canonicalOf.get(u.h) ?? u.h;
    let p = personByKey.get(key);
    if (p === undefined) {
      p = persons.length;
      personByKey.set(key, p);
      persons.push({ key, name: displayOf.get(key) ?? u.d, handles: [] });
    }
    persons[p].handles.push(u.h);
    personOfUser[i] = p;
    personOfHandle.set(u.h, p);
  });

  // ── Rounds: from the round facts, the targets and every use ──
  const rounds: Round[] = [];
  const roundByKey = new Map<string, number>();
  const roundOf = (game: number, season: string, round: string): number => {
    const key = roundKey(game, season, round);
    let r = roundByKey.get(key);
    if (r === undefined) {
      r = rounds.length;
      roundByKey.set(key, r);
      rounds.push({
        game,
        season,
        round,
        server: -1,
        target: null,
        targetCount: 0,
        host: '',
        scored: false,
        ranked: false,
        players: 0,
        submissions: 0,
        winner: -1,
        winDist: NaN,
      });
    }
    return r;
  };
  for (const [g, season, round, count, host] of index.rounds ?? []) {
    const r = rounds[roundOf(g, season, round)];
    r.targetCount = count;
    r.host = host >= 0 ? (index.hosts?.[host] ?? '') : '';
  }
  for (const [g, season, round, lat, lng] of index.answers ?? []) {
    const r = rounds[roundOf(g, season, round)];
    r.target = { lat, lng };
    // Older indexes have no target count: one target on file is all we know.
    if (r.targetCount === 0) r.targetCount = 1;
  }
  for (const r of rounds) r.scored = !!r.target && r.targetCount === 1;

  // ── Rows ──
  let n = 0,
    nLoc = 0;
  for (const u of index.users) {
    nLoc += u.p.length;
    for (const pt of u.p) n += Array.isArray(pt[2]) ? pt[2].length : 0;
  }
  const lat = new Float64Array(n),
    lng = new Float64Array(n);
  const person = new Uint32Array(n),
    round = new Uint32Array(n),
    loc = new Uint32Array(n);
  const server = new Int16Array(n);
  const rank = new Float32Array(n),
    dist = new Float32Array(n),
    placing = new Float32Array(n).fill(NaN);
  const locLat = new Float64Array(nLoc),
    locLng = new Float64Array(nLoc),
    locPerson = new Uint32Array(nLoc);

  let i = 0,
    l = 0;
  index.users.forEach((u, ui) => {
    const p = personOfUser[ui];
    for (const [la, ln, uses] of u.p) {
      locLat[l] = la;
      locLng[l] = ln;
      locPerson[l] = p;
      if (Array.isArray(uses)) {
        for (const [g, season, rd, s, rk] of uses) {
          const r = roundOf(g, season, rd);
          const R = rounds[r];
          lat[i] = la;
          lng[i] = ln;
          person[i] = p;
          round[i] = r;
          loc[i] = l;
          server[i] = s;
          rank[i] = parseRank(rk);
          dist[i] = R.scored ? haversineKm(la, ln, R.target!.lat, R.target!.lng) : NaN;
          if (!Number.isNaN(rank[i])) R.ranked = true;
          R.submissions++;
          i++;
        }
      }
      l++;
    }
  });

  // ── Orders ──
  const byPersonRound = new Uint32Array(n);
  for (let k = 0; k < n; k++) byPersonRound[k] = k;
  byPersonRound.sort((a, b) => person[a] - person[b] || round[a] - round[b]);
  const personStart = new Uint32Array(persons.length + 1);
  for (let k = 0; k < n; k++) personStart[person[k] + 1]++;
  for (let p = 0; p < persons.length; p++) personStart[p + 1] += personStart[p];

  const roundStart = new Uint32Array(rounds.length + 1);
  for (let k = 0; k < n; k++) roundStart[round[k] + 1]++;
  for (let r = 0; r < rounds.length; r++) roundStart[r + 1] += roundStart[r];
  const fill = roundStart.slice(0, rounds.length);
  const byRound = new Uint32Array(n);
  for (let k = 0; k < n; k++) byRound[fill[round[k]]++] = k;

  // ── Placings, per round ──
  // A round with one target on file is placed by distance (ties share a
  // place): it's what TPG scores, and it's measured, where a map's "placings"
  // are often just the order it lists submissions in — a third of TPG Gauntlet's
  // rounds disagree with their own distances. Recorded placings stand only
  // where distance can't say (several targets, or none).
  const serverVotes = new Map<number, number>();
  for (let r = 0; r < rounds.length; r++) {
    const R = rounds[r];
    const a = roundStart[r],
      b = roundStart[r + 1];
    // Best per person: their lowest recorded placing, their closest distance.
    const best = new Map<number, { rank: number; dist: number }>();
    serverVotes.clear();
    for (let k = a; k < b; k++) {
      const row = byRound[k];
      const p = person[row];
      const cur = best.get(p);
      if (!cur) best.set(p, { rank: rank[row], dist: dist[row] });
      else {
        cur.rank = minKnown(cur.rank, rank[row]);
        cur.dist = minKnown(cur.dist, dist[row]);
      }
      serverVotes.set(server[row], (serverVotes.get(server[row]) ?? 0) + 1);
    }
    R.players = best.size;
    let topVotes = 0;
    for (const [s, v] of serverVotes)
      if (v > topVotes) {
        topVotes = v;
        R.server = s;
      }

    const placeOf = new Map<number, number>();
    if (R.scored) {
      const ds = [...best.values()]
        .map((v) => v.dist)
        .filter((d) => !Number.isNaN(d))
        .sort((x, y) => x - y);
      for (const [p, v] of best) {
        if (Number.isNaN(v.dist)) continue;
        // Competition ranking: 1 + how many were strictly closer.
        let lo = 0,
          hi = ds.length;
        while (lo < hi) {
          const mid = (lo + hi) >> 1;
          if (ds[mid] < v.dist) lo = mid + 1;
          else hi = mid;
        }
        placeOf.set(p, lo + 1);
      }
    } else if (R.ranked) {
      for (const [p, v] of best) placeOf.set(p, v.rank);
    }
    for (let k = a; k < b; k++) {
      const row = byRound[k];
      const pl = placeOf.get(person[row]);
      if (pl !== undefined) placing[row] = pl;
    }

    // Winner: the lowest placing, closest on a tie.
    let win = -1,
      winPl = Infinity,
      winD = Infinity;
    for (const [p, v] of best) {
      const pl = placeOf.get(p);
      if (pl === undefined || Number.isNaN(pl)) continue;
      const d = Number.isNaN(v.dist) ? Infinity : v.dist;
      if (pl < winPl || (pl === winPl && d < winD)) {
        win = p;
        winPl = pl;
        winD = d;
      }
    }
    R.winner = win;
    R.winDist = win >= 0 && winD !== Infinity ? winD : NaN;
  }

  const seasons: { game: number; season: string }[] = [];
  const seasonId = new Map<string, number>();
  const seasonOf = new Uint32Array(rounds.length);
  rounds.forEach((R, r) => {
    const key = `${R.game}|${R.season}`;
    let s = seasonId.get(key);
    if (s === undefined) {
      s = seasons.length;
      seasonId.set(key, s);
      seasons.push({ game: R.game, season: R.season });
    }
    seasonOf[r] = s;
  });

  // Within a round: placing first (unknown last), then distance.
  const key = (row: number, arr: Float32Array) => (Number.isNaN(arr[row]) ? Infinity : arr[row]);
  for (let r = 0; r < rounds.length; r++) {
    const part = byRound.subarray(roundStart[r], roundStart[r + 1]);
    part.sort((x, y) => key(x, placing) - key(y, placing) || key(x, dist) - key(y, dist));
  }

  return {
    games: index.games,
    servers: index.servers ?? [],
    persons,
    rounds,
    n,
    lat,
    lng,
    person,
    round,
    server,
    loc,
    rank,
    dist,
    placing,
    nLoc,
    locLat,
    locLng,
    locPerson,
    personByKey,
    personOfHandle,
    roundByKey,
    seasons,
    seasonOf,
    byPersonRound,
    personStart,
    byRound,
    roundStart,
  };
}

/** "Season 3" / "Round 7" style labels; free-text seasons stay as they are. */
export function seasonLabel(season: string): string {
  if (!season) return 'No season';
  return /^\d+(\.\d+)?$/.test(season) ? `Season ${season}` : season;
}
export function roundLabel(round: string): string {
  if (!round) return 'Unnumbered';
  return /^\d+$/.test(round) ? `Round ${round}` : round;
}
export const shortSeason = (season: string) => (/^\d+(\.\d+)?$/.test(season) ? `S${season}` : season || '—');
export const shortRound = (round: string) => (/^\d+$/.test(round) ? `R${round}` : round || '—');
