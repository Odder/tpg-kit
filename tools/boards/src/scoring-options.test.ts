// BOARD_SCORING (scoring-options.ts): every replay on the board passes the one object, so the
// per-round breakdown cache always answers for the same land check, and the land check is the shell's
// isPointOnLand. The equivalence cases show it working (land-cup, before and after the coastline is
// known; the tabs' cases on the Scoring tab's sandbox and the Map tab's point menu); this pins that no
// call goes without it.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isPointOnLand } from '@tpg-kit/shell/settings';
import { describe, expect, it } from 'vitest';
import { BOARD_SCORING } from './scoring-options';

const SRC = dirname(fileURLToPath(import.meta.url));
/** The replays @tpg-kit/board offers, each taking ScoringOptions last, and the live fold, which scores the round in play with the same engine. */
const REPLAYS = ['breakdownFor', 'seasonBreakdown', 'roundBreakdowns', 'scoreSandbox', 'foldLiveRound'];

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return name === '__fixtures__' ? [] : sources(path);
    return /\.tsx?$/.test(name) && !/\.test(-utils)?\.tsx?$/.test(name) ? [path] : [];
  });
}

/** Each call of a replay in a source: its file, and its arguments as written. */
function calls(): { file: string; name: string; args: string }[] {
  const out: { file: string; name: string; args: string }[] = [];
  for (const path of sources(SRC)) {
    const text = readFileSync(path, 'utf8');
    for (const name of REPLAYS) {
      const re = new RegExp(`\\b${name}\\(`, 'g');
      for (let m = re.exec(text); m; m = re.exec(text)) {
        let depth = 0;
        let j = m.index + name.length;
        for (; j < text.length; j++) {
          if (text[j] === '(') depth++;
          else if (text[j] === ')' && --depth === 0) break;
        }
        out.push({ file: relative(SRC, path), name, args: text.slice(m.index + name.length + 1, j) });
      }
    }
  }
  return out;
}

describe('BOARD_SCORING', () => {
  it("is the shell's land check, isPointOnLand", () => {
    expect(BOARD_SCORING.isLand).toBe(isPointOnLand);
  });

  it('goes with every replay on the board, as the last argument', () => {
    const all = calls();
    // The data tabs' ten, the demo boards' sandbox and the page's live fold; the Scoring tab's sandbox,
    // the Map tab's field list, its map's point menu and D48's line.
    expect(all.length).toBeGreaterThanOrEqual(16);
    const at = (file: string, name: string) => all.filter((c) => c.file === file && c.name === name).length;
    expect(at(join('leaderboard', 'ScoringTab.tsx'), 'scoreSandbox')).toBe(1);
    expect(at(join('leaderboard', 'MapTab.tsx'), 'breakdownFor')).toBe(1);
    expect(at(join('leaderboard', 'LeaderboardMap.tsx'), 'breakdownFor')).toBe(1);
    expect(at('engine-note.ts', 'roundBreakdowns')).toBe(1);
    expect(all.filter((c) => c.name === 'foldLiveRound').map((c) => c.file)).toEqual(['Leaderboard.tsx']);
    for (const c of all) expect(c.args.trim().endsWith(', BOARD_SCORING'), `${c.file}: ${c.name}(${c.args})`).toBe(true);
  });
});
