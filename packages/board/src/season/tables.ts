// Table views over a SeasonFile for the stats page: one row per round, the
// eliminations with the race behind each, hot seats, a player's game log, the
// whole-season grid and the records. Pure — the page only formats and sorts.

import { formatDistance } from '@tpg-kit/base';
import type { SeasonFile, SeasonPlayer, SeasonResult, SeasonRound } from './types';
import { eliminationRace, placementPct, playerRounds, type PlayerRound } from './derive';

const median = (xs: number[]): number | null => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

/** Average rank over rounds n-2..n for everyone ranked in round n, by name. */
function raceAvgs(season: SeasonFile, n: number): Map<string, number> {
  return new Map(eliminationRace(season, n).map((r) => [r.name, r.avg]));
}

// ─── Standings ───

/**
 * Each player's average place as a share of the field it was in: 0 = 1st every
 * round, 1 = last every round. Unlike the mean rank, it doesn't flatter whoever
 * played the small late rounds (4th of 5 counts as worse than 10th of 50).
 */
export function meanPlacementShare(season: SeasonFile): Map<string, number> {
  const sums = new Map<string, { total: number; n: number }>();
  for (const round of season.rounds) {
    for (const r of round.results) {
      if (r.rank == null) continue;
      const acc = sums.get(r.p) ?? { total: 0, n: 0 };
      acc.total += placementPct(r.rank, round.alive);
      acc.n += 1;
      sums.set(r.p, acc);
    }
  }
  return new Map([...sums].map(([p, { total, n }]) => [p, total / n]));
}

// ─── Rounds ───

export interface RoundRow {
  round: SeasonRound;
  /** The official 1st. */
  top: string | null;
  /** Closest counted submission, km; null when the round has no distances (round 1). */
  closestKm: number | null;
  medianKm: number | null;
  fiveK: string[];
}

export function roundRows(season: SeasonFile): RoundRow[] {
  return season.rounds.map((round) => {
    const ranked = round.results.filter((r) => r.rank != null);
    const kms = ranked.map((r) => r.km).filter((k): k is number => k != null);
    return {
      round,
      top: ranked[0]?.p ?? null,
      closestKm: kms.length ? Math.min(...kms) : null,
      medianKm: median(kms),
      fiveK: ranked.filter((r) => r.fiveK).map((r) => r.p),
    };
  });
}

// ─── Hot seats ───

export interface HotSeatRow {
  player: SeasonPlayer;
  seats: number;
  /** Hot seats they came through: still in after the next round. */
  gotAway: number;
  /** Round numbers they were on the hot seat after, in order. */
  rounds: number[];
}

/** Everyone who was ever on the hot seat, from the rounds themselves. */
export function hotSeatRows(season: SeasonFile): HotSeatRow[] {
  const next = new Map(season.rounds.map((r, i) => [r.n, season.rounds[i + 1]]));
  const rows: HotSeatRow[] = [];
  for (const player of season.players) {
    const rounds = season.rounds.filter((r) => r.hotSeat.includes(player.name)).map((r) => r.n);
    if (!rounds.length) continue;
    const gotAway = rounds.filter((n) => !next.get(n)?.out.includes(player.name)).length;
    rows.push({ player, seats: rounds.length, gotAway, rounds });
  }
  return rows;
}

// ─── Eliminations ───

export interface CutRow {
  n: number;
  player: string;
  /** Their ranks in the race window (this round and the two before), oldest first. */
  ranks: number[];
  /** Null when they left the game rather than being cut. */
  avg: number | null;
  /** The worst average among the players who stayed in. */
  next: { name: string; avg: number } | null;
  /** How far behind the next player they were (negative: someone worse was safe). */
  margin: number | null;
  note: string | null;
}

/** One row per player who went out, with the three-round race that put them out. */
export function cutRows(season: SeasonFile): CutRow[] {
  const rows: CutRow[] = [];
  for (const round of season.rounds) {
    if (!round.out.length) continue;
    const race = eliminationRace(season, round.n);
    const stayed = race.filter((r) => !round.out.includes(r.name));
    const next = stayed[0] ? { name: stayed[0].name, avg: stayed[0].avg } : null;
    for (const name of round.out) {
      const me = race.find((r) => r.name === name);
      const left = round.results.find((r) => r.p === name)?.left;
      let note: string | null = null;
      if (left || !me) note = 'Left the game';
      else if (round.tiebreak?.out.includes(name)) {
        note = `Lost the tiebreak to ${round.tiebreak.finders.filter((f) => f !== name).join(', ')}`;
      } else {
        const safe = stayed.filter((r) => r.avg >= me.avg && round.results.find((x) => x.p === r.name)?.fiveK);
        const tied = round.out.filter((o) => o !== name && race.find((r) => r.name === o)?.avg === me.avg);
        if (safe.length) note = `${safe.map((r) => r.name).join(', ')} safe with a 5K`;
        else if (tied.length) note = `Tied with ${tied.join(', ')}`;
      }
      rows.push({
        n: round.n,
        player: name,
        ranks: me?.ranks ?? [],
        avg: left ? null : (me?.avg ?? null),
        next,
        margin: me && !left && next ? me.avg - next.avg : null,
        note,
      });
    }
  }
  return rows;
}

// ─── A player's game log ───

export interface LogRow extends PlayerRound {
  /** Their three-round average after this round; null when they had no rank. */
  avg: number | null;
  /** Hours before the round closed that the counted post went up. */
  beforeClose: number | null;
  /** Their closest known photo, when they played a different one (>1 km farther). */
  closerKm: number | null;
}

export function gameLog(season: SeasonFile, name: string): LogRow[] {
  return playerRounds(season, name).map((pr) => {
    const { round, result } = pr;
    return {
      ...pr,
      avg: result.rank != null ? (raceAvgs(season, round.n).get(name) ?? null) : null,
      beforeClose: result.h != null && round.hours != null ? Math.max(0, round.hours - result.h) : null,
      closerKm: result.bestKm != null && result.km != null && result.km - result.bestKm > 1 ? result.bestKm : null,
    };
  });
}

// ─── The whole season as one grid ───

export type GridMetric = 'place' | 'distance' | 'race' | 'posted';

export interface GridCell {
  n: number;
  /** In the round with a rank (false: not in it, or left that round). */
  played: boolean;
  /** 0 (lightest) … 4 (darkest) on the metric's ramp; null when the metric has no value. */
  level: number | null;
  /** Short text inside the cell (the rank, the race average), or ''. */
  text: string;
  /** The metric's number: rank, km, race average or hours before close (null: none). */
  value: number | null;
  found: number;
  fiveK: boolean;
  out: boolean;
  result?: SeasonResult;
}

const level = (x: number) => Math.max(0, Math.min(4, Math.floor(x * 5)));

/** Distance bands: within 10 km, 100, 500, 2,000, farther. */
export const DISTANCE_BANDS = [10, 100, 500, 2000];

function cellFor(
  metric: GridMetric,
  round: SeasonRound,
  result: SeasonResult,
  race: Map<string, number>,
  raceOrder: Map<string, number>,
): Pick<GridCell, 'level' | 'text' | 'value'> {
  const rank = result.rank!;
  switch (metric) {
    case 'place':
      return { level: level(placementPct(rank, round.alive)), text: String(rank), value: rank };
    case 'distance': {
      if (result.km == null) return { level: null, text: '', value: null };
      const band = DISTANCE_BANDS.findIndex((b) => result.km! <= b);
      return { level: band < 0 ? 4 : band, text: '', value: result.km };
    }
    case 'race': {
      const avg = race.get(result.p);
      const i = raceOrder.get(result.p);
      if (avg == null || i == null) return { level: null, text: '', value: null };
      return { level: level(race.size > 1 ? i / (race.size - 1) : 0), text: String(Math.round(avg)), value: avg };
    }
    case 'posted': {
      if (result.h == null || !round.hours) return { level: null, text: '', value: null };
      // Light = right at the close, dark = right after the photo dropped.
      return { level: level(1 - Math.min(1, result.h / round.hours)), text: '', value: Math.max(0, round.hours - result.h) };
    }
  }
}

/** Every player (by final place) × every round. */
export function seasonGrid(season: SeasonFile, metric: GridMetric): { player: SeasonPlayer; cells: GridCell[] }[] {
  const perRound = season.rounds.map((round) => {
    const race = metric === 'race' ? raceAvgs(season, round.n) : new Map<string, number>();
    // best average first, so the order is the race standing
    const raceOrder = new Map([...race.entries()].sort((a, b) => a[1] - b[1]).map(([p], i) => [p, i]));
    return { round, race, raceOrder, byName: new Map(round.results.map((r) => [r.p, r])) };
  });
  const players = [...season.players].sort((a, b) => (a.place ?? 999) - (b.place ?? 999) || a.name.localeCompare(b.name));
  return players.map((player) => ({
    player,
    cells: perRound.map(({ round, race, raceOrder, byName }) => {
      const result = byName.get(player.name);
      const base = { n: round.n, found: result?.found ?? 0, fiveK: !!result?.fiveK, out: round.out.includes(player.name), result };
      if (!result || result.rank == null) return { ...base, played: false, level: null, text: '', value: null };
      const cell = cellFor(metric, round, result, race, raceOrder);
      // A 5K is gold whatever the metric; its number still goes in the export.
      return { ...base, played: true, ...cell, ...(result.fiveK ? { level: 0, text: '5K' } : {}) };
    }),
  }));
}

// ─── Records ───

export interface RecordRow {
  label: string;
  note?: string;
  value: string;
  /** Link the row to a player's game log… */
  player?: string;
  /** …or to a round on the map. */
  round?: number;
}

export interface RecordTable {
  id: string;
  title: string;
  rows: RecordRow[];
}

/** The top of a leaderboard, keeping everyone tied with the last place shown. */
function topWithTies<T>(xs: T[], value: (x: T) => number, n: number, cap = n + 3): T[] {
  const s = [...xs].filter((x) => value(x) > 0).sort((a, b) => value(b) - value(a));
  if (s.length <= n) return s;
  const cut = value(s[n - 1]);
  return s.filter((x, i) => i < n || value(x) === cut).slice(0, cap);
}

/** The season's records. `distance` writes a distance: in km, unless the page passes the reader's unit. */
export function records(season: SeasonFile, distance: (km: number) => string = (km) => formatDistance(km, { decimals: km < 10 ? 1 : 0 })): RecordTable[] {
  const P = season.players;
  const st = season.stats;
  const roundOf = (n: number) => season.rounds.find((r) => r.n === n);
  const owners = new Map<string, { n: number; host: boolean }>();
  for (const r of season.rounds) {
    if (!r.owner) continue;
    const o = owners.get(r.owner) ?? { n: 0, host: r.hostPhoto };
    owners.set(r.owner, { n: o.n + 1, host: o.host || r.hostPhoto });
  }
  return [
    {
      id: 'wins',
      title: 'Most rounds won',
      rows: topWithTies(P, (p) => p.wins, 5).map((p) => ({ label: p.name, player: p.name, value: String(p.wins), note: `of ${p.rounds}` })),
    },
    {
      id: 'finds',
      title: 'Most finds',
      rows: topWithTies(P, (p) => p.finds, 5).map((p) => ({ label: p.name, player: p.name, value: String(p.finds), note: `of ${p.rounds}` })),
    },
    {
      id: 'first',
      title: 'First to find it',
      rows: topWithTies(P, (p) => p.firstFinds, 5).map((p) => ({ label: p.name, player: p.name, value: String(p.firstFinds), note: `of ${p.finds} finds` })),
    },
    {
      id: 'poles',
      title: 'Most poles',
      rows: topWithTies(P, (p) => p.poles, 5).map((p) => ({ label: p.name, player: p.name, value: String(p.poles) })),
    },
    {
      id: 'close',
      title: 'Closest without finding it',
      rows: st.closeCalls.slice(0, 5).map((c) => ({ label: c.p, player: c.p, note: `R${c.n}`, value: distance(c.km) })),
    },
    {
      id: 'fivek',
      title: '5Ks',
      rows: st.fiveKs.map((f) => ({ label: f.p, player: f.p, round: f.n, note: roundOf(f.n)?.label, value: `R${f.n}` })),
    },
    {
      id: 'crowded',
      title: 'Most finders in a round',
      rows: topWithTies(season.rounds, (r) => r.finders.length, 5).map((r) => ({
        label: `Round ${r.n}`,
        round: r.n,
        note: `of ${r.alive} players · ${r.label}`,
        value: String(r.finders.length),
      })),
    },
    {
      id: 'nobody',
      title: 'Nobody found it',
      rows: st.zeroFindRounds.map((n) => ({ label: `Round ${n}`, round: n, note: roundOf(n)?.label, value: `${roundOf(n)?.alive ?? ''} tried` })),
    },
    {
      id: 'hops',
      title: 'Longest hop between rounds',
      rows: topWithTies(season.rounds, (r) => r.gapKm ?? 0, 5, 5).map((r) => ({ label: `Round ${r.n}`, round: r.n, note: r.label, value: distance(r.gapKm!) })),
    },
    {
      id: 'owners',
      title: 'Most photos used',
      rows: [...owners.entries()]
        .sort((a, b) => b[1].n - a[1].n || a[0].localeCompare(b[0]))
        .filter(([, o]) => o.n > 1)
        .slice(0, 8)
        .map(([name, o]) => ({ label: o.host ? `${name} (host)` : name, ...(o.host ? {} : { player: name }), value: String(o.n) })),
    },
  ];
}
