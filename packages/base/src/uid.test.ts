// Characterisation tests: they pin what uid() does today.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { uid } from './uid';

const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
// base-36 Date.now(), a dash, then at most 8 base-36 digits of Math.random()
const FALLBACK = /^[0-9a-z]+-[0-9a-z]{0,8}$/;

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('uid', () => {
  it('returns a v4 UUID', () => {
    expect(uid()).toMatch(UUID_V4);
  });

  it('returns what crypto.randomUUID() returns', () => {
    vi.stubGlobal('crypto', { randomUUID: () => '00000000-0000-4000-8000-000000000001' });
    expect(uid()).toBe('00000000-0000-4000-8000-000000000001');
  });

  it('is unique over many calls', () => {
    const ids = Array.from({ length: 10_000 }, () => uid());
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids.filter((id) => !UUID_V4.test(id))).toEqual([]);
  });
});

describe('uid fallback (no working crypto.randomUUID)', () => {
  describe('with a fixed clock and Math.random', () => {
    beforeEach(() => {
      vi.spyOn(Date, 'now').mockReturnValue(1_700_000_000_000); // "loyw3v28" in base 36
      vi.spyOn(Math, 'random').mockReturnValue(0.123456789); // "0.4fzzzxjylrx" in base 36
    });

    it('is used when crypto.randomUUID() throws', () => {
      vi.stubGlobal('crypto', {
        randomUUID: () => {
          throw new Error('no randomUUID here');
        },
      });
      expect(uid()).toBe('loyw3v28-4fzzzxjy');
    });

    it('is used when crypto has no randomUUID (a browser page that is not a secure context)', () => {
      // The types say randomUUID always exists (universal.d.ts); at runtime it can be missing.
      vi.stubGlobal('crypto', { getRandomValues: <T>(array: T) => array });
      expect('randomUUID' in crypto).toBe(false);
      expect(uid()).toBe('loyw3v28-4fzzzxjy');
    });

    it('is used when crypto is undefined', () => {
      vi.stubGlobal('crypto', undefined);
      expect(uid()).toBe('loyw3v28-4fzzzxjy');
    });

    it('has a shorter random part when Math.random() has fewer base-36 digits, and none for 0', () => {
      vi.stubGlobal('crypto', undefined);
      vi.spyOn(Math, 'random').mockReturnValue(0.5); // "0.i"
      expect(uid()).toBe('loyw3v28-i');
      vi.spyOn(Math, 'random').mockReturnValue(0); // "0"
      expect(uid()).toBe('loyw3v28-');
    });

    it('repeats itself when the clock and Math.random() do', () => {
      vi.stubGlobal('crypto', undefined);
      expect(uid()).toBe(uid());
    });
  });

  it('has the timestamp-dash-random shape and is unique over many calls', () => {
    vi.stubGlobal('crypto', undefined);
    const before = Date.now();
    const ids = Array.from({ length: 10_000 }, () => uid());
    const after = Date.now();
    expect(new Set(ids).size).toBe(ids.length);
    const misfits = ids.filter((id) => {
      const time = Number.parseInt(id.slice(0, id.indexOf('-')), 36);
      return !FALLBACK.test(id) || time < before || time > after;
    });
    expect(misfits).toEqual([]);
  });
});
