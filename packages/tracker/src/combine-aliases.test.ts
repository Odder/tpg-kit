import { describe, it, expect } from 'vitest';
import { combineWithDiscord } from './combine-aliases';

const discord = {
  handleToAliases: new Map<string, string[]>([['player-d', ['.player-e', 'Player-d']]]),
};

describe('combineWithDiscord', () => {
  it('unions dissimilar tracker handles that share a Discord canonical', () => {
    const handles = new Set(['.player-e', 'player-d']);
    const counts = new Map([
      ['.player-e', 3],
      ['player-d', 10],
    ]);
    const out = combineWithDiscord({}, handles, discord, (h) => counts.get(h) ?? 0);
    // player-d has the most guesses → it's the canonical.
    expect(out).toEqual({ 'player-d': ['.player-e'] });
  });

  it('only unions handles that actually exist in the tracker', () => {
    const handles = new Set(['player-d']); // ".player-e" not imported
    const out = combineWithDiscord({}, handles, discord, () => 1);
    expect(out).toEqual({}); // single member → no group emitted
  });

  it('merges a Discord link across an existing tracker group', () => {
    const trackerAliases = { 'player-d': ['player-d2'] };
    const handles = new Set(['player-d', 'player-d2', '.player-e']);
    const counts = new Map([
      ['player-d', 10],
      ['player-d2', 2],
      ['.player-e', 5],
    ]);
    const out = combineWithDiscord(trackerAliases, handles, discord, (h) => counts.get(h) ?? 0);
    expect(out['player-d'].sort()).toEqual(['.player-e', 'player-d2']);
  });

  it('falls back to the tracker map untouched when Discord adds nothing', () => {
    const trackerAliases = { 'player-a': ['player-a60481'] };
    const handles = new Set(['player-a', 'player-a60481']);
    const out = combineWithDiscord(trackerAliases, handles, { handleToAliases: new Map() }, () => 1);
    expect(out).toEqual({ 'player-a': ['player-a60481'] });
  });
});
