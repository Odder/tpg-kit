import { describe, expect, it } from 'vitest';
import { createReadable, type Readable } from './readable';

/** A subscriber that records what it's called with, under a name. */
function recorder(log: string[], name: string) {
  return (value: unknown) => {
    log.push(`${name}:${String(value)}`);
  };
}

describe('createReadable', () => {
  it('starts at the initial value, and get() returns what set() stored', () => {
    const r = createReadable(1);
    expect(r.get()).toBe(1);
    r.set(2);
    expect(r.get()).toBe(2);
  });

  it('is a Readable', () => {
    const r: Readable<string> = createReadable('a');
    expect(Object.keys(r).sort()).toEqual(['get', 'set', 'subscribe']);
  });

  describe('subscribe', () => {
    it("doesn't call fn straight away", () => {
      const log: string[] = [];
      createReadable(1).subscribe(recorder(log, 'a'));
      expect(log).toEqual([]);
    });

    it('calls fn with every new value', () => {
      const log: string[] = [];
      const r = createReadable(1);
      r.subscribe(recorder(log, 'a'));
      r.set(2);
      r.set(3);
      expect(log).toEqual(['a:2', 'a:3']);
    });

    it('returns an unsubscribe that stops the calls and is harmless to call twice', () => {
      const log: string[] = [];
      const r = createReadable(1);
      const fn = recorder(log, 'a');
      const first = r.subscribe(fn);
      r.subscribe(fn); // the same fn again: a subscription of its own
      r.set(2);
      first();
      first(); // a second call doesn't remove the other subscription
      r.set(3);
      expect(log).toEqual(['a:2', 'a:2', 'a:3']);
    });
  });

  describe('set', () => {
    it('notifies in subscription order', () => {
      const log: string[] = [];
      const r = createReadable(0);
      for (const name of ['a', 'b', 'c']) r.subscribe(recorder(log, name));
      r.set(1);
      expect(log).toEqual(['a:1', 'b:1', 'c:1']);
    });

    it('notifies only when the value changed (Object.is)', () => {
      const values: unknown[] = [];
      const obj = { id: 1 };
      const r = createReadable<unknown>(obj);
      r.subscribe((v) => values.push(v));

      r.set(obj); // the same object: no change
      const copy = { id: 1 };
      r.set(copy); // equal contents, another object: a change
      r.set(Number.NaN);
      r.set(Number.NaN); // Object.is(NaN, NaN): no change
      r.set(0);
      r.set(-0); // Object.is(0, -0) is false: a change
      r.set(-0);

      expect(values).toEqual([copy, Number.NaN, 0, -0]);
      expect(Object.is(values[3], -0)).toBe(true);
    });
  });

  describe('unsubscribing during a notification', () => {
    it('a subscriber can unsubscribe itself; the others are still called, in order', () => {
      const log: string[] = [];
      const r = createReadable(0);
      r.subscribe(recorder(log, 'a'));
      const stop = r.subscribe((v) => {
        log.push(`b:${v}`);
        stop();
      });
      r.subscribe(recorder(log, 'c'));
      r.set(1);
      r.set(2);
      expect(log).toEqual(['a:1', 'b:1', 'c:1', 'a:2', 'c:2']);
    });

    it('a subscriber unsubscribed before its turn is not called', () => {
      const log: string[] = [];
      const r = createReadable(0);
      let stopC = () => {};
      r.subscribe((v) => {
        log.push(`a:${v}`);
        stopC();
      });
      r.subscribe(recorder(log, 'b'));
      stopC = r.subscribe(recorder(log, 'c'));
      r.set(1);
      expect(log).toEqual(['a:1', 'b:1']);
    });

    it('unsubscribing one that was already called changes nothing for the rest', () => {
      const log: string[] = [];
      const r = createReadable(0);
      const stopA = r.subscribe(recorder(log, 'a'));
      r.subscribe((v) => {
        log.push(`b:${v}`);
        stopA();
      });
      r.subscribe(recorder(log, 'c'));
      r.set(1);
      r.set(2);
      expect(log).toEqual(['a:1', 'b:1', 'c:1', 'b:2', 'c:2']);
    });

    it('a subscriber added during a notification hears from the next change on', () => {
      const log: string[] = [];
      const r = createReadable(0);
      let added = false;
      r.subscribe((v) => {
        log.push(`a:${v}`);
        if (!added) {
          added = true;
          r.subscribe(recorder(log, 'late'));
        }
      });
      r.set(1);
      r.set(2);
      expect(log).toEqual(['a:1', 'a:2', 'late:2']);
    });
  });

  describe('a subscriber that throws', () => {
    it("doesn't stop the others, and set rethrows its error after notifying everyone", () => {
      const log: string[] = [];
      const r = createReadable(0);
      const boom = new Error('boom');
      r.subscribe(recorder(log, 'a'));
      r.subscribe(() => {
        log.push('b:throws');
        throw boom;
      });
      r.subscribe(recorder(log, 'c'));

      let caught: unknown;
      try {
        r.set(1);
      } catch (error) {
        caught = error;
      }
      expect(caught).toBe(boom);
      expect(log).toEqual(['a:1', 'b:throws', 'c:1']);
      expect(r.get()).toBe(1); // the value is stored all the same
    });

    it('when several throw, set rethrows the first', () => {
      const r = createReadable(0);
      const first = new Error('first');
      const second = new Error('second');
      let lastCalled = false;
      r.subscribe(() => {
        throw first;
      });
      r.subscribe(() => {
        throw second;
      });
      r.subscribe(() => {
        lastCalled = true;
      });
      expect(() => r.set(1)).toThrow(first);
      expect(lastCalled).toBe(true);
    });

    it('a thrown non-Error value is rethrown as it is', () => {
      const r = createReadable(0);
      r.subscribe(() => {
        throw 'a string';
      });
      let caught: unknown;
      try {
        r.set(1);
      } catch (error) {
        caught = error;
      }
      expect(caught).toBe('a string');
    });

    it('later sets notify as usual', () => {
      const log: string[] = [];
      const r = createReadable(0);
      r.subscribe((v) => {
        if (v === 1) throw new Error('only on 1');
      });
      r.subscribe(recorder(log, 'b'));
      expect(() => r.set(1)).toThrow('only on 1');
      r.set(2);
      expect(log).toEqual(['b:1', 'b:2']);
    });
  });

  describe('set from inside a subscriber', () => {
    it('is queued: the current round finishes first, then everyone gets the newer value', () => {
      const log: string[] = [];
      const r = createReadable(0);
      r.subscribe((v) => {
        log.push(`a:${v}`);
        if (v === 1) {
          r.set(2);
          log.push(`a sees get() = ${r.get()}`);
        }
      });
      r.subscribe((v) => {
        log.push(`b:${v} (get() = ${r.get()})`);
      });
      r.set(1);
      expect(log).toEqual(['a:1', 'a sees get() = 2', 'b:1 (get() = 2)', 'a:2', 'b:2 (get() = 2)']);
      expect(r.get()).toBe(2);
    });

    it('two sets in one round are delivered in the order they were made, each in a round of its own', () => {
      const log: string[] = [];
      const r = createReadable(0);
      r.subscribe((v) => {
        log.push(`a:${v}`);
        if (v === 1) r.set(2);
      });
      r.subscribe((v) => {
        log.push(`b:${v}`);
        if (v === 1) r.set(3);
      });
      r.subscribe(recorder(log, 'c'));
      r.set(1);
      // 2 is delivered although get() was already 3 when its round began: no value is skipped
      expect(log).toEqual(['a:1', 'b:1', 'c:1', 'a:2', 'b:2', 'c:2', 'a:3', 'b:3', 'c:3']);
      expect(r.get()).toBe(3);
    });

    it('two sets from one subscriber, the second back to the first value: both are changes, delivered in order', () => {
      const log: string[] = [];
      const r = createReadable(0);
      let done = false;
      r.subscribe((v) => {
        log.push(`a:${v}`);
        if (v === 1 && !done) {
          done = true;
          r.set(2);
          r.set(1); // compared with get(), which is 2 by now: a change
        }
      });
      r.subscribe(recorder(log, 'b'));
      r.set(1);
      expect(log).toEqual(['a:1', 'b:1', 'a:2', 'b:2', 'a:1', 'b:1']);
      expect(r.get()).toBe(1);
    });

    it('a subscriber added after a set in the same round is called with that value, which get() already gave it (the late subscriber)', () => {
      const log: string[] = [];
      const r = createReadable(0);
      let seenOnSubscribe: number | undefined;
      r.subscribe((v) => {
        log.push(`a:${v}`);
        if (v === 1) {
          r.set(2); // queued: delivered after this round
          seenOnSubscribe = r.get();
          r.subscribe(recorder(log, 'late'));
        }
      });
      r.set(1);
      // the late subscriber read 2 with get(), and then hears 2 as the next change
      expect(seenOnSubscribe).toBe(2);
      expect(log).toEqual(['a:1', 'a:2', 'late:2']);
    });

    it('to the value it already has is no change', () => {
      const log: string[] = [];
      const r = createReadable(0);
      r.subscribe((v) => {
        log.push(`a:${v}`);
        r.set(v); // get() is already v
      });
      r.set(1);
      expect(log).toEqual(['a:1']);
    });

    it('never throws; the outermost set rethrows the first error of all its rounds', () => {
      const r = createReadable(0);
      const boom = new Error('boom on 2');
      let innerThrew = false;
      r.subscribe((v) => {
        if (v !== 1) return;
        try {
          r.set(2);
        } catch {
          innerThrew = true;
        }
      });
      r.subscribe((v) => {
        if (v === 2) throw boom;
      });
      expect(() => r.set(1)).toThrow(boom);
      expect(innerThrew).toBe(false);
      expect(r.get()).toBe(2);
    });
  });
});
