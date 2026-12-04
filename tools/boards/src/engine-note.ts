// D48's explanation, read round by round (D50). Each round names the scoring engine that scored its
// rows (`SnapshotRound.engine`, stamped when the host locked it). Where some published score shows no
// breakdown because its replay differs, and that round's engine isn't the one running here, the
// board says so in one line, under its tab bar on every tab (the bare numbers are on every tab, and
// the host can hide the Scoring page). The replay check itself is D48's: a row whose replay differs
// still shows no breakdown. A round that names no engine (locked before rounds recorded one) is
// unknown, never the board's own `engine` (which only names the engine that baked it), so it has
// nothing to explain a replay with and gets no line.
import { engineDiffers, isGauntlet, type LeaderboardSnapshot, roundBreakdowns, rowKey, type SnapshotRound } from '@tpg-kit/board';
import { SCORING_ENGINE } from '@tpg-kit/scoring';
import { BOARD_SCORING } from './scoring-options';

/**
 * Some published score in this round has no breakdown because its replay differs: the round has
 * published rules and its replay leaves a row out (breakdown.ts drops a row whose replayed total isn't
 * its points). The same replay, options and per-round cache as every breakdown on the board.
 */
function replayDiffers(snapshot: LeaderboardSnapshot, round: SnapshotRound): boolean {
  const replayed = roundBreakdowns(snapshot, round, BOARD_SCORING);
  return replayed !== null && round.rows.some((row) => !replayed.has(rowKey(row)));
}

/** "round 2", "rounds 2 and 3", "rounds 2, 3 and 5". */
function roundList(indexes: readonly number[]): string {
  if (indexes.length === 1) return `round ${indexes[0]}`;
  return `rounds ${indexes.slice(0, -1).join(', ')} and ${indexes[indexes.length - 1]}`;
}

/**
 * The line, or null. Each round's engine is asked before its replay, so a board whose rounds name
 * none (or this one) never replays anything here: its breakdowns are computed when, and as, its tabs
 * ask. A gauntlet shows no breakdown on any score, so it has none to miss and gets no line.
 */
export function engineNote(snapshot: LeaderboardSnapshot): string | null {
  if (isGauntlet(snapshot)) return null;
  // The rounds to explain, grouped by the engine that scored them, in the order they come.
  const byEngine = new Map<string, { name: string; version: string; rounds: number[] }>();
  for (const round of snapshot.rounds) {
    if (!engineDiffers(round, SCORING_ENGINE) || !replayDiffers(snapshot, round)) continue;
    const { name, version } = round.engine as { name: string; version: string };
    const key = JSON.stringify([name, version]);
    const group = byEngine.get(key) ?? { name, version, rounds: [] };
    group.rounds.push(round.index);
    byEngine.set(key, group);
  }
  const groups = [...byEngine.values()];
  if (groups.length === 0) return null;
  const many = groups.length > 1 || groups[0].rounds.length > 1;
  const scored = groups
    .map((g, i) => `${roundList(g.rounds)} ${i === 0 ? (g.rounds.length > 1 ? 'were scored ' : 'was scored ') : ''}by ${g.name} ${g.version}`)
    .join(groups.length > 2 ? ', ' : ' and ');
  const ours = groups.every((g) => g.name === SCORING_ENGINE.name) ? SCORING_ENGINE.version : `${SCORING_ENGINE.name} ${SCORING_ENGINE.version}`;
  return `Some scores here show no breakdown: ${scored}, and this page replays ${many ? 'them' : 'it'} with ${ours}.`;
}
