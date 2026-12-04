// Build deep links from a leaderboard round into the analysis tools.
//
// Which page they open — the classic Closest/Midpoint pages or /analysis —
// is the `analysisLinks` option's call (the app passes its flag); see
// @tpg-kit/links' toolPath. Every link starts with the `origin` the app passes.
//
// Three entry points:
//  - analyseRoundUrl → the round's target(s) only, for a quick one-dataset
//    look (it lands in the viewer's current setup, next to their own data).
//  - openRoundUrl → the target(s) AND every player's submission(s), so the
//    whole round opens with its full field (offered as a setup of its own).
//  - predictRoundUrl → the target(s) AND every player in the field by name,
//    each loaded with their whole dataset from the tracker: who'd win if
//    everyone played their best.
// Every link carries the board's scoring mode (sc=c|m) so a midpoint round
// opens in Midpoint.

import type { URLPlayer, URLTargetState } from '@tpg-kit/links';
import { toolPath, type ToolLinkOptions } from '@tpg-kit/links';
import { memberNames, roundField } from './roster';
import type { LeaderboardSnapshot, SnapshotRound } from './snapshot';

/** Where the links go: the `analysisLinks` choice (see toolPath), and the site they start on. */
export interface AnalyseLinkOptions extends ToolLinkOptions {
  /** The site's origin, e.g. `https://example.invalid` (the app passes its own). */
  origin: string;
}

/** The round's target(s), or undefined when none. */
function roundTargets(round: SnapshotRound): URLTargetState | undefined {
  const type: URLTargetState['type'] = round.targetMode === 'line' ? 'l' : round.targetMode === 'circle' ? 'c' : 'p';
  const entries: number[][] = round.targets.map((t) => {
    if (round.targetMode === 'line' && t.lineEnd) return [t.coord.lat, t.coord.lng, t.lineEnd.lat, t.lineEnd.lng];
    if (round.targetMode === 'circle') return [t.coord.lat, t.coord.lng, t.radius ?? 500];
    return [t.coord.lat, t.coord.lng];
  });
  return entries.length > 0 ? { type, entries } : undefined;
}

const scoringOf = (snapshot: LeaderboardSnapshot) => (snapshot.scorer === 'midpoint' ? 'midpoint' : 'closest');

/** Target-only link: the round's target(s), for a quick one-dataset look. */
export function analyseRoundUrl(snapshot: LeaderboardSnapshot, round: SnapshotRound, options: AnalyseLinkOptions): string {
  return `${options.origin}${toolPath({ targets: roundTargets(round), scoring: scoringOf(snapshot) }, 'single', options)}`;
}

/** Field link: the target(s) plus every submission, so the full round opens. */
export function openRoundUrl(snapshot: LeaderboardSnapshot, round: SnapshotRound, options: AnalyseLinkOptions): string {
  const isMidpoint = snapshot.scorer === 'midpoint';

  // Players + their submission point(s). Midpoint rows carry a pair (A, B) — we
  // emit them as two consecutive players, which Analysis pairs back into a team.
  const players: URLPlayer[] = [];
  for (const row of round.rows) {
    if (isMidpoint && row.players.length >= 2 && row.sourceCoords.length >= 2) {
      players.push({ name: row.players[0], points: [row.sourceCoords[0]] });
      players.push({ name: row.players[1], points: [row.sourceCoords[1]] });
    } else {
      const points = row.sourceCoords.length > 0 ? row.sourceCoords : [row.coord];
      players.push({ name: row.players[0] ?? row.name, points });
    }
  }

  return `${options.origin}${toolPath({ targets: roundTargets(round), players, scoring: scoringOf(snapshot) }, 'multi', options)}`;
}

/**
 * Prediction is closest-only for now: a midpoint field would have to pair its
 * names back into teams, and a furthest round would rank the wrong way round.
 */
export const canPredict = (snapshot: LeaderboardSnapshot) => snapshot.scorer === 'closest';

/** Prediction link: the target(s) plus the round's field, each player by name. */
export function predictRoundUrl(snapshot: LeaderboardSnapshot, round: SnapshotRound, options: AnalyseLinkOptions): string {
  const members = memberNames(snapshot);
  // A team's members load as players of their own: its best is its best member's.
  const names = [...new Set(roundField(snapshot, round).flatMap((k) => members.get(k) ?? []))];
  return `${options.origin}${toolPath({ targets: roundTargets(round), playerNames: names, scoring: 'closest' }, 'multi', options)}`;
}

/**
 * Coverage-matchup link: two competitors by name (their full datasets, not
 * just this competition's submissions), with no target and Voronoi
 * territories on — so you can see who actually owns where.
 */
export function coverageMatchupUrl(nameA: string, nameB: string, options: AnalyseLinkOptions): string {
  const path = toolPath({ playerNames: [nameA, nameB], layers: { voronoi: true }, scoring: 'closest' }, 'multi', options);
  return `${options.origin}${path}`;
}
