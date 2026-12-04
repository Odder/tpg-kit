// These pin what appMemo does.
import { createComputed, createRoot, createSignal } from 'solid-js';
import { describe, expect, it } from 'vitest';
import { appMemo } from './app-memo';

describe('appMemo', () => {
  it('outside any owner (the top of a module), it is a working memo', () => {
    const [n, setN] = createSignal(2);
    let computed = 0;
    const doubled = appMemo(() => {
      computed++;
      return n() * 2;
    });
    expect(doubled()).toBe(4);
    doubled();
    expect(computed).toBe(1); // read twice, computed once
    setN(5);
    expect(doubled()).toBe(10);
    expect(computed).toBe(2);
  });

  it("takes createMemo's arguments: the initial value and the equals option", () => {
    const [n, setN] = createSignal(1);
    const sums = appMemo<number>((prev) => prev + n(), 100);
    expect(sums()).toBe(101);
    setN(2);
    expect(sums()).toBe(103);

    const [word, setWord] = createSignal('a');
    const sameLength = appMemo(() => word(), undefined, { equals: (a, b) => a.length === b.length });
    let runs = 0;
    const dispose = createRoot((dispose) => {
      createComputed(() => {
        sameLength();
        runs++;
      });
      return dispose;
    });
    setWord('b'); // equal by its own test: nothing downstream runs
    expect(runs).toBe(1);
    setWord('cc');
    expect(runs).toBe(2);
    dispose();
  });

  it('lives as long as the app: disposing the owner it was made under does not stop it', () => {
    const [n, setN] = createSignal(1);
    let memo!: () => number;
    createRoot((dispose) => {
      memo = appMemo(() => n() + 1);
      dispose();
    });
    setN(10);
    expect(memo()).toBe(11);
    const seen: number[] = [];
    const dispose = createRoot((dispose) => {
      createComputed(() => seen.push(memo()));
      return dispose;
    });
    setN(20);
    expect(seen).toEqual([11, 21]);
    dispose();
  });
});
