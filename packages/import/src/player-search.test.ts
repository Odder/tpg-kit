import { describe, it, expect } from 'vitest';
import { fuzzySearchUsers, relevanceScore, relevanceThreshold } from './player-search';
import type { User } from './user';

const u = (name: string): User => ({ discord_id: name, name, username: name, pointCount: 0 });

describe('fuzzySearchUsers — trailing flair (Discord display names)', () => {
  const users = [u('CoolGuy'), u('Random'), u('Snowy'), u('Aardvark')];

  it('matches a clean username decorated with trailing icons/flair', () => {
    expect(fuzzySearchUsers('CoolGuy 🎮 | TeamX', users, 1)[0]?.name).toBe('CoolGuy');
  });

  it('matches with a trailing clan tag', () => {
    expect(fuzzySearchUsers('Snowy [TPG]', users, 1)[0]?.name).toBe('Snowy');
  });

  it('still matches exact names', () => {
    expect(fuzzySearchUsers('Aardvark', users, 1)[0]?.name).toBe('Aardvark');
  });

  it('does not match wildly different names', () => {
    expect(fuzzySearchUsers('Zxqwerty', users, 1).length).toBe(0);
  });

  it('does not let trailing-discount rescue a bad prefix', () => {
    // "Xandar..." shares no useful prefix with any user → stays unmatched.
    expect(fuzzySearchUsers('Xandar the Great 🚀', users, 1).length).toBe(0);
  });
});

describe('fuzzySearchUsers — relevance threshold', () => {
  const users = [u('norpix'), u('nordic_wanderer'), u('connor'), u('bar'), u('Snowy'), u('Aardvark')];

  it('does not match unrelated names of the same length', () => {
    // Old behavior: a 3-char query tolerated 2 full replacements, so "nor"
    // matched "bar". Now only genuinely related names come back.
    const names = fuzzySearchUsers('nor', users, 6).map((p) => p.name);
    expect(names).toContain('norpix');
    expect(names).not.toContain('bar');
    expect(names).not.toContain('Snowy');
  });

  it('ranks prefix matches above mid-string matches', () => {
    const names = fuzzySearchUsers('nor', users, 6).map((p) => p.name);
    expect(names.indexOf('norpix')).toBeLessThan(names.indexOf('connor'));
  });

  it('always matches partial names, even inside long targets', () => {
    expect(fuzzySearchUsers('wander', users, 6).map((p) => p.name)).toContain('nordic_wanderer');
    // Short prefix of a long name still shows up.
    expect(fuzzySearchUsers('nor', users, 6).map((p) => p.name)).toContain('nordic_wanderer');
  });

  it('tolerates a single typo in a name', () => {
    expect(fuzzySearchUsers('norpux', users, 1)[0]?.name).toBe('norpix'); // replacement
    expect(fuzzySearchUsers('nopix', users, 1)[0]?.name).toBe('norpix'); // missing char
    expect(fuzzySearchUsers('noprix', users, 1)[0]?.name).toBe('norpix'); // adjacent swap
  });

  it('rejects loosely similar names that long queries used to drag in', () => {
    // Old threshold grew 0.6 per char, so 8 chars allowed ~4.8 edits.
    const names = fuzzySearchUsers('northman', users, 6).map((p) => p.name);
    expect(names).not.toContain('connor');
    expect(names).not.toContain('Aardvark');
  });
});

describe('relevanceScore — cross-source group ranking', () => {
  it('orders match quality: exact < prefix < mid-substring', () => {
    const exact = relevanceScore('norway', 'norway');
    const prefix = relevanceScore('norway', 'norway-trip.csv');
    const mid = relevanceScore('norway', 'trip-norway.csv');
    expect(exact).toBeLessThan(prefix);
    expect(prefix).toBeLessThan(mid);
  });

  it('a typo match passes the threshold but ranks below a clean prefix match', () => {
    const typo = relevanceScore('norway', 'norwya'); // adjacent swap
    expect(typo).toBeLessThanOrEqual(relevanceThreshold('norway'));
    expect(relevanceScore('norway', 'norway-trip.csv')).toBeLessThan(typo);
  });

  it('containment always beats the threshold, regardless of target length', () => {
    const score = relevanceScore('no', 'a-very-long-file-name-with-no-inside.csv');
    expect(score).toBeLessThan(relevanceThreshold('no'));
  });

  it('rejects unrelated names via the shared threshold', () => {
    expect(relevanceScore('norway', 'players.csv')).toBeGreaterThan(relevanceThreshold('norway'));
  });
});
