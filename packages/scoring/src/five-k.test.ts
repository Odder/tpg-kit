import { describe, expect, it } from 'vitest';
import { fiveKKm, fiveKLabel, normalizeFiveKMeters } from './five-k';

describe('5K distance', () => {
  it('stores whole metres in range, and the default as absent', () => {
    expect(normalizeFiveKMeters(20)).toBe(20);
    expect(normalizeFiveKMeters('25')).toBe(25);
    expect(normalizeFiveKMeters(12.4)).toBe(12);
    expect(normalizeFiveKMeters(100)).toBeUndefined();
    expect(normalizeFiveKMeters(0)).toBe(1);
    expect(normalizeFiveKMeters(99999)).toBe(5000);
    for (const junk of [undefined, null, '', 'abc', NaN, Infinity, {}]) expect(normalizeFiveKMeters(junk)).toBeUndefined();
  });

  it('reads back as km and as a label', () => {
    expect(fiveKKm(undefined)).toBe(0.1);
    expect(fiveKKm(20)).toBe(0.02);
    expect(fiveKLabel(undefined)).toBe('100 m');
    expect(fiveKLabel(1500)).toBe('1.5 km');
  });
});
