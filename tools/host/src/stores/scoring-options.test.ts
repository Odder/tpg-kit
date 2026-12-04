// HOST_SCORING (scoring-options.ts): the land check is the shell's isPointOnLand, and every scoring
// call in the host store passes it last, as the board's BOARD_SCORING goes with every replay on the
// board. host-land.test.ts shows it
// working: a submission at sea scores as sea on screen, on the live board, at the lock and at the
// next round's lock.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isPointOnLand } from '@tpg-kit/shell/settings';
import { describe, expect, it } from 'vitest';
import { HOST_SCORING } from './scoring-options';

/** The calls that score a round: computeRoundOutcome (@tpg-kit/scoring), and the lock's two (@tpg-kit/browser/host). */
const SCORERS = ['computeRoundOutcome', 'lockRoundIn', 'startNextRoundIn'];

/** Each call of a scorer in a file (the store's, by default): its name and its arguments as written. */
function calls(file = 'host.ts', scorers = SCORERS): { name: string; args: string }[] {
  const text = readFileSync(join(dirname(fileURLToPath(import.meta.url)), file), 'utf8');
  const out: { name: string; args: string }[] = [];
  for (const name of scorers) {
    const re = new RegExp(`\\b${name}\\(`, 'g');
    for (let m = re.exec(text); m; m = re.exec(text)) {
      let depth = 0;
      let j = m.index + name.length;
      for (; j < text.length; j++) {
        if (text[j] === '(') depth++;
        else if (text[j] === ')' && --depth === 0) break;
      }
      out.push({ name, args: text.slice(m.index + name.length + 1, j) });
    }
  }
  return out;
}

describe('HOST_SCORING', () => {
  it("is the shell's land check, isPointOnLand", () => {
    expect(HOST_SCORING).toEqual({ isLand: isPointOnLand });
    expect(HOST_SCORING.isLand).toBe(isPointOnLand);
  });

  it('goes with every scoring call in the store, as the last argument', () => {
    const all = calls();
    // The round on screen and the live board's copy; the lock command; the next round's command.
    expect(all.map((c) => c.name)).toEqual(['computeRoundOutcome', 'computeRoundOutcome', 'lockRoundIn', 'startNextRoundIn']);
    for (const c of all) expect(c.args.trim().endsWith(', HOST_SCORING'), `${c.name}(${c.args})`).toBe(true);
  });

  it("goes with the frame's leaderboard too (the Leaderboard page's and the Submissions map's rows)", () => {
    const all = calls('../Host.tsx', ['computeLeaderboard', ...SCORERS]);
    expect(all.map((c) => c.name)).toEqual(['computeLeaderboard']);
    for (const c of all) expect(c.args.replace(/\s+/g, ' ').trim().endsWith(', HOST_SCORING'), `${c.name}(${c.args})`).toBe(true);
  });
});
