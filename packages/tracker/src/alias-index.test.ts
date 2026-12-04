import { describe, it, expect } from 'vitest';
import { buildAliasIndex, resolveHandle, aliasesForHandle } from './alias-index';

const PLAYERS = [
  { canonical_name: 'player-a', aliases: ['Bravo', 'player-a'] },
  { canonical_name: 'player-b', aliases: ['Charlie', 'player-b'] },
  // Two players share the alias "Echo" → ambiguous.
  { canonical_name: 'echo_a', aliases: ['Echo', 'echo_a'] },
  { canonical_name: 'echo_b', aliases: ['Echo', 'echo_b'] },
];

describe('alias index', () => {
  const idx = buildAliasIndex(PLAYERS);

  it('resolves an unambiguous in-game name to its Discord handle', () => {
    expect(resolveHandle(idx, 'Bravo')).toBe('player-a');
    expect(resolveHandle(idx, 'Charlie')).toBe('player-b');
  });

  it('is case- and whitespace-insensitive', () => {
    expect(resolveHandle(idx, '  bRaVo ')).toBe('player-a');
  });

  it('returns null for an ambiguous name (shared across players)', () => {
    expect(resolveHandle(idx, 'Echo')).toBeNull();
    // …but the disambiguated aliases still resolve.
    expect(resolveHandle(idx, 'echo_a')).toBe('echo_a');
    expect(resolveHandle(idx, 'echo_b')).toBe('echo_b');
  });

  it('returns null for an unknown name', () => {
    expect(resolveHandle(idx, 'nobody')).toBeNull();
  });

  it('lists a handle’s aliases (for finding your own games)', () => {
    expect(aliasesForHandle(idx, 'player-a')).toEqual(['Bravo', 'player-a']);
    expect(aliasesForHandle(idx, 'PLAYER-A')).toEqual(['Bravo', 'player-a']);
    expect(aliasesForHandle(idx, 'unknown')).toEqual([]);
  });
});
