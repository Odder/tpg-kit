import { describe, it, expect } from 'vitest';
import { splitFlags, stripFlagEmojis } from './FlagText';

describe('splitFlags', () => {
  it('returns null when there is no flag', () => {
    expect(splitFlags('player-c')).toBeNull();
    expect(splitFlags('')).toBeNull();
  });

  it('splits a trailing flag (the common case for names)', () => {
    expect(splitFlags('player-a 🇷🇺')).toEqual([
      { flag: false, text: 'player-a' },
      { flag: true, code: 'RU' },
    ]);
  });

  it('splits a leading flag', () => {
    expect(splitFlags('🇺🇸 player-b')).toEqual([
      { flag: true, code: 'US' },
      { flag: false, text: 'player-b' },
    ]);
  });

  it('handles a flag in the middle and multiple flags', () => {
    expect(splitFlags('A 🇬🇧 B 🇫🇷')).toEqual([
      { flag: false, text: 'A' },
      { flag: true, code: 'GB' },
      { flag: false, text: 'B' },
      { flag: true, code: 'FR' },
    ]);
  });
});

describe('stripFlagEmojis', () => {
  it('removes flags and tidies whitespace (for non-DOM map labels)', () => {
    expect(stripFlagEmojis('player-a 🇷🇺')).toBe('player-a');
    expect(stripFlagEmojis('🇺🇸 player-b')).toBe('player-b');
    expect(stripFlagEmojis('A 🇬🇧 B')).toBe('A B');
    expect(stripFlagEmojis('player-c')).toBe('player-c');
  });
});
