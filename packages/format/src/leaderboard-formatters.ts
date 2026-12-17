import { formatDistance, convertDistance, getDistanceUnitLabel, type DistanceFormatOptions } from '@tpg-kit/geo';
import { formatCoordinate } from '@tpg-kit/geo';
import type { Point, ClosestPointResult, PlayerLeaderboardResult, CombinationResult, TeamLeaderboardResult } from '@tpg-kit/geo';
import type { TPGResult, CoverageResult, DistanceResult, GauntletResult } from './simulator-types';

type LocationResolver = (coord: { lat: number; lng: number }) => string | undefined;

// ── Helpers ──

/** Regional indicator flag emoji pattern: two codepoints in U+1F1E6..U+1F1FF */
const FLAG_EMOJI_REGEX = /[\u{1F1E6}-\u{1F1FF}]{2}\s*/gu;

function resolveLocation(point: Point, getCachedLocation?: LocationResolver): string {
  if (getCachedLocation) {
    const cached = getCachedLocation(point);
    if (cached) return cached;
  }
  return point.location || point.description || formatCoordinate(point.lat, point.lng);
}

/** Strip flag emojis for TSV (they break spreadsheets) */
function stripFlags(text: string): string {
  return text.replace(FLAG_EMOJI_REGEX, '').trim();
}

function resolveLocationTSV(point: Point, getCachedLocation?: LocationResolver): string {
  return sanitizeTSV(stripFlags(resolveLocation(point, getCachedLocation)));
}

function rankPrefix(index: number): string {
  if (index === 0) return '🥇';
  if (index === 1) return '🥈';
  if (index === 2) return '🥉';
  return `#${index + 1}`;
}

function sanitizeTSV(value: string): string {
  return value.replace(/[\t\r\n]/g, ' ');
}

/** Raw numeric distance for TSV (no unit suffix), in the unit the options name */
function rawDistance(km: number, options: DistanceFormatOptions): string {
  const value = convertDistance(km, options);
  if (value < 1) return value.toFixed(3);
  if (value < 10) return value.toFixed(2);
  if (value < 100) return value.toFixed(1);
  return Math.round(value).toString();
}

// ── Closest Single ──

export function closestSingleDiscord(results: ClosestPointResult[], getCachedLocation?: LocationResolver, options: DistanceFormatOptions = {}): string {
  const lines = ['Closest Points', ''];
  for (let i = 0; i < results.length; i++) {
    const r = results[i];
    const loc = resolveLocation(r.point, getCachedLocation);
    const coords = formatCoordinate(r.point.lat, r.point.lng, 6);
    lines.push(`${rankPrefix(i)} ${formatDistance(r.distanceToTarget, options)} — ${loc} (${coords})`);
  }
  return lines.join('\n');
}

export function closestSingleTSV(results: ClosestPointResult[], getCachedLocation?: LocationResolver, options: DistanceFormatOptions = {}): string {
  const unit = getDistanceUnitLabel(options);
  const rows = [`Rank\tDistance (${unit})\tLatitude\tLongitude\tDescription\tLocation`];
  for (let i = 0; i < results.length; i++) {
    const r = results[i];
    const loc = resolveLocationTSV(r.point, getCachedLocation);
    const desc = sanitizeTSV(stripFlags(r.point.description || ''));
    rows.push([i + 1, rawDistance(r.distanceToTarget, options), r.point.lat, r.point.lng, desc, loc].join('\t'));
  }
  return rows.join('\n');
}

// ── Closest Multi ──

export function closestMultiDiscord(results: PlayerLeaderboardResult[], getCachedLocation?: LocationResolver, options: DistanceFormatOptions = {}): string {
  const lines = ['Closest Points', ''];
  for (let i = 0; i < results.length; i++) {
    const r = results[i];
    const loc = resolveLocation(r.closestPoint, getCachedLocation);
    const coords = formatCoordinate(r.closestPoint.lat, r.closestPoint.lng, 6);
    lines.push(`${rankPrefix(i)} ${r.player.data.name || r.player.name} — ${formatDistance(r.distanceToTarget, options)} — ${loc} (${coords})`);
  }
  return lines.join('\n');
}

export function closestMultiTSV(results: PlayerLeaderboardResult[], getCachedLocation?: LocationResolver, options: DistanceFormatOptions = {}): string {
  const unit = getDistanceUnitLabel(options);
  const rows = [`Rank\tPlayer\tDistance (${unit})\tLatitude\tLongitude\tDescription\tLocation`];
  for (let i = 0; i < results.length; i++) {
    const r = results[i];
    const loc = resolveLocationTSV(r.closestPoint, getCachedLocation);
    const desc = sanitizeTSV(stripFlags(r.closestPoint.description || ''));
    rows.push(
      [
        i + 1,
        sanitizeTSV(r.player.data.name || r.player.name),
        rawDistance(r.distanceToTarget, options),
        r.closestPoint.lat,
        r.closestPoint.lng,
        desc,
        loc,
      ].join('\t'),
    );
  }
  return rows.join('\n');
}

// ── Midpoint Single ──

export function midpointSingleDiscord(results: CombinationResult[], getCachedLocation?: LocationResolver, options: DistanceFormatOptions = {}): string {
  const lines = ['Best Combinations', ''];
  for (let i = 0; i < results.length; i++) {
    const r = results[i];
    const midLoc = resolveLocation(r.midpoint, getCachedLocation);
    const midCoords = formatCoordinate(r.midpoint.lat, r.midpoint.lng, 6);
    const aLoc = resolveLocation(r.pointA, getCachedLocation);
    const bLoc = resolveLocation(r.pointB, getCachedLocation);
    lines.push(`${rankPrefix(i)} ${formatDistance(r.distanceToTarget!, options)} — Midpoint: ${midLoc} (${midCoords})`);
    lines.push(`   ${aLoc} + ${bLoc} · ${formatDistance(r.distanceAB, options)} apart`);
  }
  return lines.join('\n');
}

export function midpointSingleTSV(results: CombinationResult[], getCachedLocation?: LocationResolver, options: DistanceFormatOptions = {}): string {
  const unit = getDistanceUnitLabel(options);
  const rows = [
    `Rank\tDistance to Target (${unit})\tMidpoint Lat\tMidpoint Lng\tMidpoint Location\tA Lat\tA Lng\tA Location\tB Lat\tB Lng\tB Location\tDistance AB (${unit})`,
  ];
  for (let i = 0; i < results.length; i++) {
    const r = results[i];
    const midLoc = resolveLocationTSV(r.midpoint, getCachedLocation);
    const aLoc = resolveLocationTSV(r.pointA, getCachedLocation);
    const bLoc = resolveLocationTSV(r.pointB, getCachedLocation);
    rows.push(
      [
        i + 1,
        rawDistance(r.distanceToTarget!, options),
        r.midpoint.lat,
        r.midpoint.lng,
        midLoc,
        r.pointA.lat,
        r.pointA.lng,
        aLoc,
        r.pointB.lat,
        r.pointB.lng,
        bLoc,
        rawDistance(r.distanceAB, options),
      ].join('\t'),
    );
  }
  return rows.join('\n');
}

// ── Midpoint Multi ──

export function midpointMultiDiscord(results: TeamLeaderboardResult[], getCachedLocation?: LocationResolver, options: DistanceFormatOptions = {}): string {
  const lines = ['Best Combinations', ''];
  for (let i = 0; i < results.length; i++) {
    const r = results[i];
    const midLoc = resolveLocation(r.midpoint, getCachedLocation);
    const midCoords = formatCoordinate(r.midpoint.lat, r.midpoint.lng, 6);
    const aLoc = resolveLocation(r.pointA, getCachedLocation);
    const bLoc = resolveLocation(r.pointB, getCachedLocation);
    lines.push(`${rankPrefix(i)} ${r.team.name} — ${formatDistance(r.distanceToTarget, options)} — Midpoint: ${midLoc} (${midCoords})`);
    lines.push(`   ${aLoc} + ${bLoc} · ${formatDistance(r.distanceAB, options)} apart`);
  }
  return lines.join('\n');
}

export function midpointMultiTSV(results: TeamLeaderboardResult[], getCachedLocation?: LocationResolver, options: DistanceFormatOptions = {}): string {
  const unit = getDistanceUnitLabel(options);
  const rows = [
    `Rank\tTeam\tDistance to Target (${unit})\tMidpoint Lat\tMidpoint Lng\tMidpoint Location\tA Lat\tA Lng\tA Location\tB Lat\tB Lng\tB Location\tDistance AB (${unit})`,
  ];
  for (let i = 0; i < results.length; i++) {
    const r = results[i];
    const midLoc = resolveLocationTSV(r.midpoint, getCachedLocation);
    const aLoc = resolveLocationTSV(r.pointA, getCachedLocation);
    const bLoc = resolveLocationTSV(r.pointB, getCachedLocation);
    rows.push(
      [
        i + 1,
        sanitizeTSV(r.team.name),
        rawDistance(r.distanceToTarget, options),
        r.midpoint.lat,
        r.midpoint.lng,
        midLoc,
        r.pointA.lat,
        r.pointA.lng,
        aLoc,
        r.pointB.lat,
        r.pointB.lng,
        bLoc,
        rawDistance(r.distanceAB, options),
      ].join('\t'),
    );
  }
  return rows.join('\n');
}

// ── TPG Simulation ──

export function tpgDiscord(results: TPGResult[]): string {
  const games = results[0]?.configurationsPlayed ?? 0;
  const lines = [`TPG Results (${games.toLocaleString('en-US')} games)`, ''];
  for (let i = 0; i < results.length; i++) {
    const r = results[i];
    lines.push(
      `${rankPrefix(i)} ${r.participant.name} — Avg Pos: ${r.avgPosition.toFixed(2)} · Win: ${r.winRate.toFixed(1)}% · Top 3: ${r.podiumRate.toFixed(0)}%`,
    );
  }
  return lines.join('\n');
}

export function tpgTSV(results: TPGResult[]): string {
  const rows = ['Rank\tName\tAvg Position\tAvg Points\tWin Rate %\tPodium Rate %\tGames'];
  for (let i = 0; i < results.length; i++) {
    const r = results[i];
    rows.push(
      [
        i + 1,
        sanitizeTSV(r.participant.name),
        r.avgPosition.toFixed(2),
        r.avgPoints.toFixed(1),
        r.winRate.toFixed(1),
        r.podiumRate.toFixed(1),
        r.configurationsPlayed,
      ].join('\t'),
    );
  }
  return rows.join('\n');
}

// ── Coverage Simulation ──

export function coverageDiscord(results: CoverageResult[], totalLandSamples: number): string {
  const lines = [`Coverage Results (${totalLandSamples.toLocaleString('en-US')} land samples)`, ''];
  for (let i = 0; i < results.length; i++) {
    const r = results[i];
    lines.push(`${rankPrefix(i)} ${r.participant.name} — Land: ${r.landPercent.toFixed(1)}% · Global: ${r.totalPercent.toFixed(1)}%`);
  }
  return lines.join('\n');
}

export function coverageTSV(results: CoverageResult[]): string {
  const rows = ['Rank\tName\tLand %\tGlobal %\tLand Wins\tTotal Wins'];
  for (let i = 0; i < results.length; i++) {
    const r = results[i];
    rows.push([i + 1, sanitizeTSV(r.participant.name), r.landPercent.toFixed(1), r.totalPercent.toFixed(1), r.landWins, r.totalWins].join('\t'));
  }
  return rows.join('\n');
}

// ── Distance Simulation ──

export function distanceDiscord(results: DistanceResult[], options: DistanceFormatOptions = {}): string {
  const lines = ['Avg Distance Results (lower = better)', ''];
  for (let i = 0; i < results.length; i++) {
    const r = results[i];
    lines.push(
      `${rankPrefix(i)} ${r.participant.name} — Land: ${formatDistance(r.avgLandDistance, options)} · Global: ${formatDistance(r.avgDistance, options)}`,
    );
  }
  return lines.join('\n');
}

export function distanceTSV(results: DistanceResult[], options: DistanceFormatOptions = {}): string {
  const unit = getDistanceUnitLabel(options);
  const rows = [`Rank\tName\tAvg Land Distance (${unit})\tAvg Global Distance (${unit})`];
  for (let i = 0; i < results.length; i++) {
    const r = results[i];
    rows.push([i + 1, sanitizeTSV(r.participant.name), rawDistance(r.avgLandDistance, options), rawDistance(r.avgDistance, options)].join('\t'));
  }
  return rows.join('\n');
}

// ── Gauntlet Simulation ──

export function gauntletDiscord(results: GauntletResult[]): string {
  const gauntlets = results[0]?.gauntletsPlayed ?? 0;
  const lines = [`Gauntlet Results (${gauntlets.toLocaleString('en-US')} gauntlets)`, ''];
  for (let i = 0; i < results.length; i++) {
    const r = results[i];
    lines.push(
      `${rankPrefix(i)} ${r.participant.name} — Avg Rank: ${r.avgRank.toFixed(2)} · Win: ${r.winRate.toFixed(1)}% · Avg Rounds: ${r.avgRoundsLasted.toFixed(1)}`,
    );
  }
  return lines.join('\n');
}

export function gauntletTSV(results: GauntletResult[]): string {
  const rows = ['Rank\tName\tAvg Rank\tWin Rate %\tAvg Rounds Lasted\tGauntlets'];
  for (let i = 0; i < results.length; i++) {
    const r = results[i];
    rows.push([i + 1, sanitizeTSV(r.participant.name), r.avgRank.toFixed(2), r.winRate.toFixed(1), r.avgRoundsLasted.toFixed(1), r.gauntletsPlayed].join('\t'));
  }
  return rows.join('\n');
}
