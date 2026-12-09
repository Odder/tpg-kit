// What the page and its tabs rely on a board to carry. A board is JSON a host published, read as it is,
// and a part that's missing throws where a tab reads it. The page asks here before it puts a republished
// board on screen in place of one that works (Leaderboard.tsx), and its own lines over the whole board
// (the round in play folded in, the engine's note, the live strip) step aside for a board that fails it.
// A first board that fails it still shows: its masthead and its tab bar, and each tab that can't read it
// says so under its own boundary.
import type { LeaderboardSnapshot } from '@tpg-kit/board';

const isObject = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x);
const isCoordinate = (x: unknown) => isObject(x) && Number.isFinite(x.lat) && Number.isFinite(x.lng);

/** What a round lacks, or null. `n` is its number on the board, from 1. */
function roundProblem(round: unknown, n: number): string | null {
  if (!isObject(round)) return `round ${n} isn't a round`;
  if (!Array.isArray(round.rows)) return `round ${n} has no rows`;
  const row = round.rows.findIndex((r) => !isObject(r) || !isCoordinate(r.coord));
  if (row >= 0) return `round ${n}'s row ${row + 1} has no coordinates`;
  if (!Array.isArray(round.targets)) return `round ${n} has no targets`;
  const at = round.targets.findIndex((t) => !isObject(t) || !isCoordinate(t.coord));
  return at < 0 ? null : `round ${n}'s target ${at + 1} has no coordinates`;
}

/**
 * What a board lacks that the page or a tab reads, in a few words, or null when it has it all: its
 * format, its players (each by its key), its standings (of a kind, and the rows a standard or gauntlet
 * one ranks), its rounds, each with its rows and its targets, each row and target where it is, and the
 * Scoring page's rules when it publishes that page.
 */
export function boardProblem(board: LeaderboardSnapshot | unknown): string | null {
  if (!isObject(board)) return "it isn't a board";
  if (!isObject(board.format)) return 'no format';
  if (!Array.isArray(board.competitors)) return 'no players';
  const keyless = board.competitors.findIndex((c) => !isObject(c) || typeof c.key !== 'string');
  if (keyless >= 0) return `player ${keyless + 1} has no key`;
  const standings = board.standings;
  if (!isObject(standings) || typeof standings.kind !== 'string') return 'no standings';
  if ((standings.kind === 'standard' || standings.kind === 'gauntlet') && !Array.isArray(standings.rows)) return 'no rows in the standings';
  if (!Array.isArray(board.rounds)) return 'no rounds';
  for (const [i, round] of board.rounds.entries()) {
    const problem = roundProblem(round, i + 1);
    if (problem) return problem;
  }
  if (board.hiddenTabs !== undefined && !Array.isArray(board.hiddenTabs)) return 'hidden tabs that are no list';
  const scoring = board.scoring;
  if (scoring !== undefined) {
    if (!isObject(scoring) || !isObject(scoring.format)) return 'scoring rules with no format';
    if (!isObject(scoring.current) || !isObject(scoring.current.formula) || !Array.isArray(scoring.current.formula.terms))
      return 'scoring rules with no current rules';
  }
  return null;
}
