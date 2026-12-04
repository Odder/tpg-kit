import { describe, it, expect } from 'vitest';
import { checkCompliance, median, ruleFor } from './rules';
import type { AuditRound } from './audit';

const at = (number: number, lat: number, lng: number, extra: Partial<AuditRound> = {}): AuditRound => ({
  number,
  game: 1,
  season: 1,
  lat,
  lng,
  continent: 'Europe',
  country: 'XX',
  coastal: false,
  endTs: null,
  ...extra,
});

describe('ruleFor', () => {
  it('knows World TPG’s two eras', () => {
    for (const season of [0, 1, 2, 3, 4]) {
      const rule = ruleFor(1, season);
      expect(rule?.kind).toBe('fixed');
      expect(rule && rule.kind === 'fixed' ? rule.km : 0).toBe(5000);
    }
    expect(ruleFor(1, 5)?.kind).toBe('median-submissions');
  });

  it('assumes nothing about the other games', () => {
    expect(ruleFor(2, 3)).toBeNull(); // US TPG
    expect(ruleFor(3, 1)).toBeNull(); // Median TPG
  });
});

describe('median', () => {
  it('handles both parities and the empty case', () => {
    expect(median([3, 1, 2])).toBe(2);
    expect(median([4, 1, 3, 2])).toBe(2.5);
    expect(median([7])).toBe(7);
    expect(median([])).toBeNull();
  });

  it('does not mutate its input', () => {
    const values = [3, 1, 2];
    median(values);
    expect(values).toEqual([3, 1, 2]);
  });
});

describe('checkCompliance', () => {
  it('passes a draw that always clears the radius', () => {
    // Roughly 60° of longitude at the equator ≈ 6 670 km.
    const rounds = [at(1, 0, 0), at(2, 0, 60), at(3, 0, 120), at(4, 0, 180)];
    const result = checkCompliance(rounds, () => 5000);
    expect(result.violations).toBe(0);
    expect(result.checked).toBe(3);
    expect(result.unknown).toBe(0);
    expect(result.minKm).toBeGreaterThan(6000);
    expect(result.minMarginKm).toBeGreaterThan(1000);
    expect(result.worst).toBeNull();
  });

  it('catches a hop that lands inside the exclusion', () => {
    const rounds = [at(1, 0, 0), at(2, 0, 5), at(3, 0, 120)];
    const result = checkCompliance(rounds, () => 5000);
    expect(result.violations).toBe(1);
    expect(result.worst?.from).toBe(1);
    expect(result.worst?.to).toBe(2);
    expect(result.minMarginKm).toBeLessThan(0);
  });

  it('reports pairs whose radius is unknown instead of assuming one', () => {
    const rounds = [at(1, 0, 0), at(2, 0, 5), at(3, 0, 120)];
    const result = checkCompliance(rounds, (r) => (r.number === 1 ? null : 5000));
    expect(result.unknown).toBe(1);
    expect(result.checked).toBe(1);
    expect(result.violations).toBe(0); // the close pair was the unknown one
    expect(result.pairs.find((p) => p.from === 1)?.ok).toBeNull();
  });

  it('lets each round set its own radius', () => {
    // Round 1 demands 5 000 km and gets 556; round 2 demands 100 and gets far more.
    const rounds = [at(1, 0, 0), at(2, 0, 5), at(3, 0, 120)];
    const result = checkCompliance(rounds, (r) => (r.number === 1 ? 5000 : 100));
    expect(result.violations).toBe(1);
    expect(result.pairs.find((p) => p.from === 2)?.ok).toBe(true);
  });

  it('never constrains across a game boundary', () => {
    // Two games' rounds interleaved by the sort would otherwise fake a breach.
    const rounds = [at(1, 0, 0), at(50, 0, 0.5, { game: 2 })];
    const result = checkCompliance(rounds, () => 5000);
    expect(result.pairs).toHaveLength(0);
    expect(result.violations).toBe(0);
  });

  it('is empty for a single round', () => {
    const result = checkCompliance([at(1, 0, 0)], () => 5000);
    expect(result.pairs).toHaveLength(0);
    expect(result.minKm).toBe(0);
    expect(result.minMarginKm).toBeNull();
  });
});
