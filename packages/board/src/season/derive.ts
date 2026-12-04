// Pure views over a SeasonFile for the explorer: a player's season round by
// round, the elimination race after any round, and the colours and labels the
// page shares between the map, the panel and the timeline.

import type { LatLng, SeasonFile, SeasonPlayer, SeasonResult, SeasonRound } from './types';
import type { Coordinate } from '@tpg-kit/geo';
import { ordinal } from '@tpg-kit/format';

/**
 * One hue per continent, in the dataviz reference palette's categorical order
 * (dark-surface steps; validated: adjacent CVD ΔE ≥ 8.4, normal-vision ≥ 19).
 * Order follows how often the season went there.
 */
export const CONTINENTS: { name: string; color: string }[] = [
  { name: 'Asia', color: '#3987e5' },
  { name: 'Europe', color: '#d95926' },
  { name: 'North America', color: '#199e70' },
  { name: 'South America', color: '#c98500' },
  { name: 'Oceania', color: '#d55181' },
  { name: 'Africa', color: '#9085e9' },
];

export function continentColor(name: string): string {
  return CONTINENTS.find((c) => c.name === name)?.color ?? '#94a3b8';
}

export const coord = (ll: LatLng): Coordinate => ({ lat: ll[0], lng: ll[1] });

/**
 * Where a result sits on the map. A 5K is claimed without coordinates (it's
 * within 100 m by definition), so it's drawn on the target itself.
 */
export function resultLatLng(result: SeasonResult, round: { target: LatLng }): LatLng | null {
  return result.ll ?? (result.fiveK ? round.target : null);
}

/** "1st" / "out in round 32" style one-liner for a player's season. */
export function finishLine(season: SeasonFile, p: SeasonPlayer): string {
  if (p.status === 'left') return `Left the game in round ${p.outRound}`;
  if (season.winner === p.name) return `Won the season · played all ${p.rounds} rounds`;
  if (p.status === 'alive') return `Still in · played all ${p.rounds} rounds`;
  const how = p.outVia === 'tiebreak' ? ' (tiebreak)' : '';
  const place = p.place ? `Finished ${ordinal(p.place)} · ` : '';
  return `${place}out in round ${p.outRound}${how}`;
}

/** 0 = won the round, 1 = last. */
export function placementPct(rank: number, alive: number): number {
  return alive > 1 ? (rank - 1) / (alive - 1) : 0;
}

/** Finished in the top quarter of the field. */
export function isTopQuarter(rank: number, alive: number): boolean {
  return placementPct(rank, alive) <= 0.25;
}

export function roundByN(season: SeasonFile, n: number): SeasonRound | undefined {
  return season.rounds.find((r) => r.n === n);
}

export function playerByName(season: SeasonFile, name: string): SeasonPlayer | undefined {
  return season.players.find((p) => p.name === name);
}

export interface PlayerRound {
  round: SeasonRound;
  result: SeasonResult;
  /** 0 = best, 1 = worst; null when they had no rank (left the game). */
  pct: number | null;
  pole: boolean;
  hotSeat: boolean;
  out: boolean;
}

/** Every round the player had a result in, in order. */
export function playerRounds(season: SeasonFile, name: string): PlayerRound[] {
  const out: PlayerRound[] = [];
  for (const round of season.rounds) {
    const result = round.results.find((r) => r.p === name);
    if (!result) continue;
    out.push({
      round,
      result,
      pct: result.rank != null ? placementPct(result.rank, round.alive) : null,
      pole: round.pole.includes(name),
      hotSeat: round.hotSeat.includes(name),
      out: round.out.includes(name),
    });
  }
  return out;
}

export interface RaceRow {
  name: string;
  /** Average official rank over this round and the two before it. */
  avg: number;
  ranks: number[];
}

/**
 * The elimination race as it stood after round `n`: everyone ranked in that
 * round, by their average placement over rounds n-2..n (the rounds they played
 * of those), worst first. This is the gauntlet's cut; it doesn't model 5K
 * safety or tiebreaks, which the round's own Out / Hot seat lines record.
 */
export function eliminationRace(season: SeasonFile, n: number): RaceRow[] {
  const window = season.rounds.filter((r) => r.n >= n - 2 && r.n <= n);
  const current = window.find((r) => r.n === n);
  if (!current) return [];
  const rows: RaceRow[] = [];
  for (const res of current.results) {
    if (res.rank == null) continue;
    const ranks: number[] = [];
    for (const r of window) {
      const mine = r.results.find((x) => x.p === res.p);
      if (mine?.rank != null) ranks.push(mine.rank);
    }
    rows.push({ name: res.p, avg: ranks.reduce((a, b) => a + b, 0) / ranks.length, ranks });
  }
  return rows.sort((a, b) => b.avg - a.avg || a.name.localeCompare(b.name));
}

/** Players with enough finds for a speed score to mean something, fastest first. */
export function finderSpeedTable(season: SeasonFile, minFinds = 5): SeasonPlayer[] {
  return season.players.filter((p) => p.finder && p.finds >= minFinds).sort((a, b) => b.finder!.speed - a.finder!.speed);
}

/** "2 h 05 m", "47 min" — for the post-time lines. */
export function fmtHours(h: number): string {
  if (h < 1) return `${Math.round(h * 60)} min`;
  const whole = Math.floor(h);
  const min = Math.round((h - whole) * 60);
  return min ? `${whole} h ${String(min).padStart(2, '0')} m` : `${whole} h`;
}

export function pct(x: number): string {
  return `${Math.round(x * 100)}%`;
}

/** "Aug 8" from an ISO instant, in the viewer's locale. */
export function fmtDay(iso: string | null): string {
  if (!iso) return '';
  return new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

/** The round numbers in play order (the explorer's timeline). */
export function roundNumbers(season: SeasonFile): number[] {
  return season.rounds.map((r) => r.n);
}

/** Total eliminations (players cut or knocked out, not players who left). */
export function eliminationCount(season: SeasonFile): number {
  return season.players.filter((p) => p.status === 'out').length;
}
