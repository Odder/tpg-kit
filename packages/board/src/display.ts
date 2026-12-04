// The board's display helpers: distances and points as the board shows them, the 5K (bullseye)
// tallies, how fresh the live round is, and a competitor's round-by-round record. The board's pages
// and the Games pages both use them (D59: moved here so neither tool imports the other).

import { rowKey, type LeaderboardSnapshot, type SnapshotRound, type SnapshotRow } from './snapshot';
import type { LocationInfo } from '@tpg-kit/import';
import { fiveKKm } from '@tpg-kit/scoring';
import { isDistanceOnly } from './live';
import type { Coordinate } from '@tpg-kit/geo';

/** Board distances carry two decimals (10 m): close finishes read apart instead
 *  of both showing "152 km". The games pages pass 0 for their tight columns. */
const KM_DECIMALS = 2;

export function fmtKm(km: number, decimals = KM_DECIMALS): string {
  return `${km.toLocaleString(undefined, { minimumFractionDigits: decimals, maximumFractionDigits: decimals })} km`;
}
export function fmtPts(p: number): string {
  // Thousands get separators; the single decimal only shows when it's non-zero
  // ("12,906" / "88.9") — big totals were unreadable as "270726.0".
  const r = Math.round(p * 10) / 10;
  return r.toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 1 });
}
/** Sub-kilometre distance in metres (e.g. "42 m") — for 5K-grade precision. */
export function fmtMeters(km: number): string {
  return `${Math.round(km * 1000).toLocaleString()} m`;
}
/** Distance that stays readable up close: whole metres under 1 km, else km to
 *  `decimals` places (two on the board). */
export function fmtDist(km: number, decimals = KM_DECIMALS): string {
  return km < 1 ? fmtMeters(km) : fmtKm(km, decimals);
}

// ─── 5K (bullseye) detection ─────────────────────────────────
// A "5K" is a near-perfect hit: within 100 m of the round's target, unless
// the host set their own distance (`fiveKMeters` on the snapshot).

/** Pass the board's `snapshot.fiveKMeters` — absent means TPG's 100 m. */
export function is5K(distanceKm: number, fiveKMeters: number | undefined): boolean {
  return distanceKm <= fiveKKm(fiveKMeters);
}

/** One 5K hit — a submission that landed within the board's 5K distance. */
export interface FiveKHit {
  round: SnapshotRound;
  row: SnapshotRow;
  key: string;
  name: string;
  coord: Coordinate;
  distanceKm: number;
}

/** Every 5K across the competition, closest-first (ties broken by latest round). */
export function fiveKHits(snapshot: LeaderboardSnapshot): FiveKHit[] {
  const out: FiveKHit[] = [];
  for (const round of snapshot.rounds) {
    for (const row of round.rows) {
      if (is5K(row.distanceKm, snapshot.fiveKMeters)) {
        out.push({ round, row, key: rowKey(row), name: row.name, coord: row.coord, distanceKm: row.distanceKm });
      }
    }
  }
  return out.sort((a, b) => a.distanceKm - b.distanceKm || b.round.index - a.round.index);
}

/** A player's bullseye tally — how the "most 5Ks" leaderboard is built. */
export interface FiveKLeader {
  key: string;
  name: string;
  /** How many 5Ks they've landed across the competition. */
  count: number;
  /** Their tightest hit (km) — the tie-breaker and a bragging-rights stat. */
  closestKm: number;
  /** Latest round they hit a 5K in — powers the "fresh" flourish. */
  lastRound: number;
}

/**
 * Players ranked by how many 5Ks they've hit — the celebration leaderboard.
 * Most-first, ties broken by the tightest single hit, then by who hit one most
 * recently. Anyone with at least one bullseye is included.
 */
export function fiveKLeaders(snapshot: LeaderboardSnapshot): FiveKLeader[] {
  const byKey = new Map<string, FiveKLeader>();
  for (const h of fiveKHits(snapshot)) {
    const cur = byKey.get(h.key);
    if (cur) {
      cur.count++;
      cur.closestKm = Math.min(cur.closestKm, h.distanceKm);
      cur.lastRound = Math.max(cur.lastRound, h.round.index);
    } else {
      byKey.set(h.key, { key: h.key, name: h.name, count: 1, closestKm: h.distanceKm, lastRound: h.round.index });
    }
  }
  return [...byKey.values()].sort((a, b) => b.count - a.count || a.closestKm - b.closestKm || b.lastRound - a.lastRound);
}

/** A country's bullseye tally — one entry in the "countries 5K'd" list. */
export interface FiveKCountry {
  /** ISO alpha-2 code, or null for open-water / unresolved hits. */
  code: string | null;
  /** Display name (e.g. "United States", or "Open water" for the null bucket). */
  label: string;
  /** How many 5Ks landed in this country. */
  count: number;
  /** The tightest hit from here (km) — the tie-breaker and a bragging stat. */
  closestKm: number;
}

/**
 * Tally the unique countries across the given 5K hits, most-first. A country is
 * defined by where the *submission* landed — reverse-geocoding `hit.coord`, the
 * guess itself — not the target line it was aiming at. `locate` resolves a coord
 * to its country (see identifyLocationsBatch); land hits group by ISO code, and
 * hits with no country (ocean, or an unresolved lookup) collect in one "Open
 * water" bucket. Ties broken by the tightest single hit.
 */
export function fiveKCountriesFrom(hits: FiveKHit[], locate: (coord: Coordinate) => LocationInfo | null): FiveKCountry[] {
  const byKey = new Map<string, FiveKCountry>();
  for (const h of hits) {
    const info = locate(h.coord);
    const code = info?.countryCode || null;
    const label = info?.countryName || 'Open water';
    const key = code ?? '\u0000water';
    const cur = byKey.get(key);
    if (cur) {
      cur.count++;
      cur.closestKm = Math.min(cur.closestKm, h.distanceKm);
    } else {
      byKey.set(key, { code, label, count: 1, closestKm: h.distanceKm });
    }
  }
  return [...byKey.values()].sort((a, b) => b.count - a.count || a.closestKm - b.closestKm);
}

/** "Updated 12 s ago" — how fresh the live round is. */
export function updatedAgo(ms: number): string {
  const seconds = Math.max(0, Math.round(ms / 1000));
  return seconds < 120 ? `Updated ${seconds} s ago` : `Updated ${Math.round(seconds / 60)} min ago`;
}

/** One line of a competitor's round-by-round record. */
export interface PlayerRoundLine {
  index: number;
  name: string;
  distanceKm: number;
  points: number;
  rank: number;
  fieldSize: number;
  /** A host "score as" ruling on that round's row, if any (see SnapshotRow). */
  scoreAs?: SnapshotRow['scoreAs'];
  scoredAt?: Coordinate;
  /** The live round only: this submission is still waiting for a host's check. */
  unverified?: boolean;
  /** The live round on a board with no published rules: no points to show. */
  distanceOnly?: boolean;
}

/** A competitor's per-round history, in round order (skips rounds they missed). */
export function playerHistory(snapshot: LeaderboardSnapshot, key: string): PlayerRoundLine[] {
  const out: PlayerRoundLine[] = [];
  for (const r of snapshot.rounds) {
    const row = r.rows.find((rr) => rowKey(rr) === key);
    if (!row) continue;
    out.push({
      index: r.index,
      name: r.name ?? `Round ${r.index}`,
      distanceKm: row.distanceKm,
      points: row.points,
      rank: row.rank,
      fieldSize: r.rows.length,
      ...(row.scoreAs ? { scoreAs: row.scoreAs } : {}),
      ...(row.scoredAt ? { scoredAt: row.scoredAt } : {}),
      ...(row.unverified ? { unverified: true } : {}),
      ...(isDistanceOnly(r) ? { distanceOnly: true } : {}),
    });
  }
  return out;
}
