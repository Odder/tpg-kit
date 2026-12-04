import { describe, expect, it } from 'vitest';
import { nearestIndices } from './nearest';

const fullSort = (d: Float64Array, cap: number) =>
  Array.from({ length: d.length }, (_, i) => i)
    .sort((a, b) => d[a] - d[b])
    .slice(0, cap);

describe('nearestIndices', () => {
  it('matches a full sort, capped or not', () => {
    for (const [count, cap] of [
      [5, 500],
      [500, 500],
      [501, 500],
      [5000, 17],
      [1, 1],
    ]) {
      const d = Float64Array.from({ length: count }, () => Math.random() * 1000);
      expect(nearestIndices(d, count, cap)).toEqual(fullSort(d, cap));
    }
  });

  it('keeps ties stable enough to be deterministic', () => {
    const d = Float64Array.from([5, 1, 1, 9, 1]);
    expect(nearestIndices(d, 5, 3).map((i) => d[i])).toEqual([1, 1, 1]);
  });

  it('beats a full sort at 200k', () => {
    const n = 200_000;
    const d = Float64Array.from({ length: n }, () => Math.random());
    let t = performance.now();
    const near = nearestIndices(d, n, 500);
    const heapMs = performance.now() - t;
    t = performance.now();
    const sorted = fullSort(d, 500);
    const sortMs = performance.now() - t;
    console.log(`200k: nearest ${heapMs.toFixed(0)} ms vs full sort ${sortMs.toFixed(0)} ms`);
    expect(near).toEqual(sorted);
    expect(heapMs).toBeLessThan(sortMs);
  });
});
