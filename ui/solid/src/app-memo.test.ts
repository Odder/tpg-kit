// These pin what appMemo does.
import { createEffect, createRoot, createSignal, flush } from 'solid-js';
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
    expect(doubled()).toBe(4); // a write shows at the next flush
    flush();
    expect(doubled()).toBe(10);
    expect(computed).toBe(2);
  });

  it("takes createMemo's arguments: the previous value and the equals option", () => {
    const [n, setN] = createSignal(1);
    const sums = appMemo<number>((prev = 100) => prev + n());
    expect(sums()).toBe(101);
    setN(2);
    flush();
    expect(sums()).toBe(103);

    const [word, setWord] = createSignal('a');
    const sameLength = appMemo(() => word(), { equals: (a, b) => a.length === b.length });
    let runs = 0;
    const dispose = createRoot((dispose) => {
      createEffect(
        () => {
          sameLength();
          runs++;
        },
        () => {},
      );
      return dispose;
    });
    flush();
    setWord('b'); // equal by its own test: nothing downstream runs
    flush();
    expect(runs).toBe(1);
    setWord('cc');
    flush();
    expect(runs).toBe(2);
    dispose();
  });

  it('stays computed while nobody observes it: once per change, whoever reads and however often', () => {
    const [n, setN] = createSignal(1);
    let computed = 0;
    const doubled = appMemo(() => {
      computed++;
      return n() * 2;
    });
    const observeOnce = () => {
      const dispose = createRoot((dispose) => {
        createEffect(doubled, () => {});
        return dispose;
      });
      flush();
      dispose();
      flush();
    };
    observeOnce(); // a page reads it, and goes
    observeOnce(); // then another
    doubled(); // and a handler, with nobody observing
    doubled();
    expect(computed).toBe(1); // a memo with no owner would be at 4: dropped with each last observer
    setN(2);
    flush();
    expect(doubled()).toBe(4);
    expect(computed).toBe(2);
  });

  it('lives as long as the app: disposing the owner it was made under does not stop it', () => {
    const [n, setN] = createSignal(1);
    let memo!: () => number;
    createRoot((dispose) => {
      memo = appMemo(() => n() + 1);
      dispose();
    });
    setN(10);
    flush();
    expect(memo()).toBe(11);
    const seen: number[] = [];
    const dispose = createRoot((dispose) => {
      createEffect(memo, (v) => void seen.push(v));
      return dispose;
    });
    flush();
    setN(20);
    flush();
    expect(seen).toEqual([11, 21]);
    dispose();
  });
});
