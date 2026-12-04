// Characterisation tests: they pin what the colour helpers do today. Their output is saved into
// teams and players, so a change here changes stored colours.
import { describe, expect, it } from 'vitest';
import { getColor, getColorForId, getColors } from './colors';

const HEX = /^#[0-9a-f]{6}$/;

describe('getColor', () => {
  it('reads the curated palette for the first 60 indices', () => {
    expect(getColor(0)).toBe('#e74c3c');
    expect(getColor(1)).toBe('#3498db');
    expect(getColor(59)).toBe('#3cb371');
    expect(new Set(getColors(60)).size).toBe(60);
  });

  it('generates more colours past the palette, the same every time', () => {
    expect([getColor(60), getColor(61), getColor(62), getColor(999)]).toEqual(['#862d2d', '#2251c3', '#9ef425', '#9fdfa0']);
    expect(getColors(200).every((c) => HEX.test(c))).toBe(true);
  });

  it('wraps at 1000, after the seed is added', () => {
    expect(getColor(1000)).toBe(getColor(0));
    expect(getColor(1059)).toBe(getColor(59));
    expect(getColor(5, 995)).toBe('#e74c3c');
  });

  it('shifts the sequence by the seed', () => {
    expect(getColor(0, 1)).toBe(getColor(1));
    expect(getColor(59, 1)).toBe(getColor(60));
  });

  it('gives undefined for an index that is negative or not whole, as it always has', () => {
    expect(getColor(-1)).toBeUndefined();
    expect(getColor(1.5)).toBeUndefined();
  });
});

describe('getColors', () => {
  it('is getColor over 0..count-1', () => {
    expect(getColors(3)).toEqual(['#e74c3c', '#3498db', '#f1c40f']);
    expect(getColors(0)).toEqual([]);
    expect(getColors(2, 10)).toEqual([getColor(10), getColor(11)]);
  });
});

describe('getColorForId', () => {
  it('gives an id the same palette colour every time', () => {
    expect(getColorForId('player-a')).toBe('#4169e1');
    expect(getColorForId('player-b')).toBe('#ff4500');
    expect(getColorForId('game-1')).toBe('#40e0d0');
    expect(getColorForId('')).toBe('#e74c3c');
  });

  it('shifts by the seed', () => {
    expect(getColorForId('player-a', 3)).toBe('#98fb98');
    expect(getColorForId('', 3)).toBe(getColor(3));
  });
});
