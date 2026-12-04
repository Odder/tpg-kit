import { createReadable, type Readable } from '@tpg-kit/base';
import { createComputed, createEffect, createMemo, createRoot, createSignal } from 'solid-js';
import { describe, expect, it } from 'vitest';
import { fromReadable } from './from-readable';

/** A createReadable that counts its subscriptions. */
function counted<T>(initial: T) {
  const inner = createReadable(initial);
  const counts = { subscribed: 0, unsubscribed: 0 };
  const r: Readable<T> = {
    get: inner.get,
    subscribe(fn) {
      counts.subscribed++;
      const stop = inner.subscribe(fn);
      return () => {
        counts.unsubscribed++;
        stop();
      };
    },
  };
  return { r, set: inner.set, counts, live: () => counts.subscribed - counts.unsubscribed };
}

/** A Readable that publishes every value it's given, equal or not (createReadable never would). */
function loose<T>(initial: T) {
  let value = initial;
  const subscribers = new Set<(v: T) => void>();
  const r: Readable<T> = {
    get: () => value,
    subscribe(fn) {
      const sub = (v: T) => fn(v); // its own entry, even for the same fn
      subscribers.add(sub);
      return () => subscribers.delete(sub);
    },
  };
  const publish = (v: T) => {
    value = v;
    for (const fn of [...subscribers]) fn(v);
  };
  return { r, publish };
}

describe('fromReadable', () => {
  it('subscribes on first use, once, and a computation follows every new value', () => {
    const { r, set, counts } = counted(1);
    const seen: number[] = [];
    const dispose = createRoot((dispose) => {
      const value = fromReadable(r);
      expect(counts.subscribed).toBe(0); // nothing until it's read
      createComputed(() => seen.push(value()));
      value();
      value();
      return dispose;
    });
    expect(counts.subscribed).toBe(1);
    set(2);
    set(3);
    expect(seen).toEqual([1, 2, 3]);
    dispose();
  });

  it('starts at the value the Readable has when it is first read', () => {
    const { r, set } = counted('a');
    createRoot((dispose) => {
      const value = fromReadable(r);
      set('b'); // before the first read
      expect(value()).toBe('b');
      dispose();
    });
  });

  it('memos and effects follow it too', () => {
    const { r, set } = counted(2);
    const effects: number[] = [];
    const dispose = createRoot((dispose) => {
      const value = fromReadable(r);
      const squared = createMemo(() => value() ** 2);
      createEffect(() => effects.push(squared()));
      return dispose;
    });
    set(3);
    set(-3); // the memo's value doesn't change: the effect doesn't run
    set(4);
    expect(effects).toEqual([4, 9, 16]);
    dispose();
  });

  it('unsubscribes when its owner is disposed, and reads the current value untracked after', () => {
    const { r, set, counts, live } = counted(1);
    let runs = 0;
    let value!: () => number;
    const dispose = createRoot((dispose) => {
      value = fromReadable(r);
      createComputed(() => {
        value();
        runs++;
      });
      return dispose;
    });
    expect(live()).toBe(1);
    dispose();
    expect(counts).toEqual({ subscribed: 1, unsubscribed: 1 });
    set(5);
    expect(runs).toBe(1); // the disposed computation never runs again
    expect(value()).toBe(5); // the current value, read straight from the Readable…
    let laterRuns = 0;
    const disposeLater = createRoot((d) => {
      createComputed(() => {
        value(); // …untracked, even inside a computation
        laterRuns++;
      });
      return d;
    });
    set(6);
    expect(laterRuns).toBe(1);
    expect(counts).toEqual({ subscribed: 1, unsubscribed: 1 }); // and it never subscribes again
    disposeLater();
  });

  it("never subscribes if it's never read, and disposal has nothing to undo", () => {
    const { r, set, counts } = counted(1);
    createRoot((dispose) => {
      fromReadable(r);
      dispose();
    });
    set(2);
    expect(counts).toEqual({ subscribed: 0, unsubscribed: 0 });
  });

  it("made inside a computation, it lives until that computation's next run", () => {
    const { r, set, counts, live } = counted(10);
    const [trigger, setTrigger] = createSignal(0);
    const seen: string[] = [];
    const dispose = createRoot((dispose) => {
      createComputed(() => {
        const t = trigger();
        const value = fromReadable(r);
        createComputed(() => seen.push(`${t}:${value()}`));
      });
      return dispose;
    });
    expect(live()).toBe(1);
    set(11);
    setTrigger(1); // the outer computation re-runs: the old subscription ends, a new one starts
    expect(counts).toEqual({ subscribed: 2, unsubscribed: 1 });
    set(12);
    expect(seen).toEqual(['0:10', '0:11', '1:11', '1:12']);
    dispose();
    expect(live()).toBe(0);
  });

  it('runs nothing for a value equal to the current one (Object.is, as the Readable compares)', () => {
    const { r, publish } = loose<number | { n: number }>(0);
    let runs = 0;
    const dispose = createRoot((dispose) => {
      const value = fromReadable(r);
      createComputed(() => {
        value();
        runs++;
      });
      return dispose;
    });
    publish(0); // the same value
    expect(runs).toBe(1);
    publish(-0); // Object.is(-0, 0) is false: a change (=== would have missed it)
    expect(runs).toBe(2);
    publish(0);
    expect(runs).toBe(3);
    publish(Number.NaN);
    expect(runs).toBe(4);
    publish(Number.NaN); // Object.is(NaN, NaN) is true: no run (=== would have run)
    expect(runs).toBe(4);
    const obj = { n: 1 };
    publish(obj);
    publish(obj); // the same object
    expect(runs).toBe(5);
    publish({ n: 1 }); // an equal-looking but new object is a change
    expect(runs).toBe(6);
    dispose();
  });

  it('outside an owner it subscribes on first use and never unsubscribes, like a module-level signal', () => {
    const { r, set, counts } = counted(1);
    const value = fromReadable(r); // no owner here
    expect(counts.subscribed).toBe(0);
    expect(value()).toBe(1);
    expect(counts.subscribed).toBe(1);
    const seen: number[] = [];
    const dispose = createRoot((dispose) => {
      createComputed(() => seen.push(value()));
      return dispose;
    });
    set(2);
    dispose(); // a reader going away doesn't end the subscription
    set(3);
    expect(value()).toBe(3);
    expect(seen).toEqual([1, 2]);
    expect(counts).toEqual({ subscribed: 1, unsubscribed: 0 });
  });

  it('stores a function value as it is, never calling it as an updater', () => {
    const f = () => 'one';
    const g = () => 'two';
    const { r, set } = counted<() => string>(f);
    createRoot((dispose) => {
      const value = fromReadable(r);
      expect(value()).toBe(f);
      set(g);
      expect(value()).toBe(g);
      dispose();
    });
  });

  it('a computation that sets the Readable from inside its run sees every value, in order', () => {
    const { r, set } = counted(0);
    const seen: number[] = [];
    const dispose = createRoot((dispose) => {
      const value = fromReadable(r);
      createComputed(() => {
        const v = value();
        seen.push(v);
        if (v === 1) set(2); // queued by the Readable, delivered after this round
      });
      return dispose;
    });
    set(1);
    expect(seen).toEqual([0, 1, 2]);
    expect(r.get()).toBe(2);
    dispose();
  });
});
