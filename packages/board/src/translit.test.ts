import { describe, it, expect } from 'vitest';
import { romanize, compareNames, nameMatches } from './translit';

describe('romanize', () => {
  it('romanizes Cyrillic phonetically', () => {
    expect(romanize('Шоплер')).toBe('shopler');
    expect(romanize('Вина')).toBe('vina');
    expect(romanize('Андрей')).toBe('andrey');
    expect(romanize('Яна')).toBe('yana');
  });

  it('folds Latin accents and lowercases', () => {
    expect(romanize('José')).toBe('jose');
    expect(romanize('Renée')).toBe('renee');
  });

  it('leaves plain Latin names alone', () => {
    expect(romanize('Belmonte')).toBe('belmonte');
  });
});

describe('nameMatches', () => {
  it('finds a Cyrillic name by its Latin romanization', () => {
    expect(nameMatches('Шоплер', 'shopler')).toBe(true);
    expect(nameMatches('Шоплер', 'sho')).toBe(true);
    expect(nameMatches('Шоплер', 'sh')).toBe(true);
  });

  it('still matches the literal script and Latin names', () => {
    expect(nameMatches('Шоплер', 'шо')).toBe(true); // Cyrillic keyboard
    expect(nameMatches('Belmonte', 'mont')).toBe(true); // substring
  });

  it('rejects non-matches', () => {
    expect(nameMatches('Шоплер', 'vina')).toBe(false);
    expect(nameMatches('Belmonte', 'zzz')).toBe(false);
  });

  it('an empty query matches everything', () => {
    expect(nameMatches('anything', '')).toBe(true);
  });
});

describe('compareNames', () => {
  it('sorts a Cyrillic name by its romanization, interleaved with Latin', () => {
    const names = ['Zeb', 'Шоплер', 'Sam', 'Abe'];
    const sorted = [...names].sort(compareNames);
    // Шоплер → "shopler" lands between Sam and Zeb, not dumped at an end.
    expect(sorted).toEqual(['Abe', 'Sam', 'Шоплер', 'Zeb']);
  });
});
