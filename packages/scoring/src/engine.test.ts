// The engine a board records (D48) is this package at its package.json version. The runtime file
// can't read package.json (depcruise's core-src-stays-in-src), so this pins the two together: a
// version bump fails here until engine.ts says the same.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { SCORING_ENGINE } from './engine';
import * as scoring from './index';

const pkg = JSON.parse(readFileSync(fileURLToPath(new URL('../package.json', import.meta.url)), 'utf8')) as {
  name: string;
  version: string;
};

describe('SCORING_ENGINE', () => {
  it('names this package at its package.json version', () => {
    expect(SCORING_ENGINE).toEqual({ name: pkg.name, version: pkg.version });
    expect(SCORING_ENGINE.name).toBe('@tpg-kit/scoring');
  });

  it('has the name and the version and nothing else', () => {
    expect(Object.keys(SCORING_ENGINE).sort()).toEqual(['name', 'version']);
  });

  it("can't be changed by whoever reads it", () => {
    expect(Object.isFrozen(SCORING_ENGINE)).toBe(true);
    expect(() => {
      (SCORING_ENGINE as { version: string }).version = '9.9.9';
    }).toThrow(TypeError);
    expect(SCORING_ENGINE.version).toBe(pkg.version);
  });

  it("is the package's export", () => {
    expect(scoring.SCORING_ENGINE).toBe(SCORING_ENGINE);
  });
});
