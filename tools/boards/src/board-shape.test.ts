// What board-shape.ts says a board lacks, over a board the engine scored (boards.world.test-utils.ts)
// with one part taken away or changed at a time.
import { describe, expect, it } from 'vitest';
import { SCORED } from './board.cases.test-utils';
import { boardProblem } from './board-shape';
import { scoredBoard } from './boards.world.test-utils';

// biome-ignore lint/suspicious/noExplicitAny: a board is changed the way a hand-edited JSON file can be.
type Json = Record<string, any>;
/** scored-cup as published, changed by `change` (a fresh copy each time). */
const board = (change: (b: Json) => void = () => {}): Json => {
  const b = structuredClone(scoredBoard(SCORED).snapshot) as Json;
  change(b);
  return b;
};

describe('a board the page can show', () => {
  it('is one the host published as it should be', () => {
    expect(boardProblem(board())).toBeNull();
  });

  it('may leave out what is optional: the scoring rules, the hidden tabs', () => {
    expect(
      boardProblem(
        board((b) => {
          delete b.scoring;
          delete b.hiddenTabs;
        }),
      ),
    ).toBeNull();
  });

  it('may have standings with no rows when its format ranks no rows (a bracket)', () => {
    expect(boardProblem(board((b) => (b.standings = { kind: 'bracket', rounds: [], champion: null, championName: null, totalRounds: 3 })))).toBeNull();
  });

  it('may have no rounds yet, and a round with no target (the tab that needs one says so)', () => {
    expect(boardProblem(board((b) => (b.rounds = [])))).toBeNull();
    expect(boardProblem(board((b) => (b.rounds[2].targets = [])))).toBeNull();
  });
});

describe('a board the page can’t show, and what it lacks', () => {
  const cases: [string, (b: Json) => void, string][] = [
    ['not an object', () => {}, "it isn't a board"],
    ['no format', (b) => delete b.format, 'no format'],
    ['no players', (b) => delete b.competitors, 'no players'],
    ['a player without a key', (b) => delete b.competitors[1].key, 'player 2 has no key'],
    ['no standings', (b) => delete b.standings, 'no standings'],
    ['standings of no kind', (b) => delete b.standings.kind, 'no standings'],
    ['standard standings with no rows', (b) => delete b.standings.rows, 'no rows in the standings'],
    ['no rounds', (b) => delete b.rounds, 'no rounds'],
    ['a round that is no round', (b) => (b.rounds[1] = null), "round 2 isn't a round"],
    ['a round without rows', (b) => delete b.rounds[1].rows, 'round 2 has no rows'],
    ['a row without coordinates', (b) => delete b.rounds[1].rows[2].coord, "round 2's row 3 has no coordinates"],
    ['a round without targets', (b) => delete b.rounds[2].targets, 'round 3 has no targets'],
    ['a target without coordinates', (b) => delete b.rounds[0].targets[0].coord, "round 1's target 1 has no coordinates"],
    ['a target with half its coordinates', (b) => delete b.rounds[0].targets[0].coord.lng, "round 1's target 1 has no coordinates"],
    ['hidden tabs that are no list', (b) => (b.hiddenTabs = 'scoring'), 'hidden tabs that are no list'],
    ['scoring rules with no format', (b) => delete b.scoring.format, 'scoring rules with no format'],
    ['scoring rules with no current rules', (b) => delete b.scoring.current, 'scoring rules with no current rules'],
    ['current rules with no formula', (b) => delete b.scoring.current.formula, 'scoring rules with no current rules'],
  ];
  for (const [name, change, problem] of cases)
    it(name, () => {
      expect(boardProblem(name === 'not an object' ? [board()] : board(change))).toBe(problem);
    });
});
