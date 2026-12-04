// The lattice decoder (`t=pL…`), around the fix for both widths 0:
//   L1: a body whose two width characters are both A (width 0) used to loop forever once it was
//       42 characters or longer. It now decodes as no point decoding, as 41 characters did;
//   L2: a width character outside the alphabet takes the default width, 5;
//   L3: lattice sets whose K·D is exactly a power of 76, the boundary in optimiseStride;
//   L4: the code before the fix and the code after it decode a generated corpus the same
//       (lattice.test-utils.ts).
// Every expected value is what the code before the fix gave.

import vm from 'node:vm';
import { describe, expect, it } from 'vitest';
import { decodeURLState, encodeURLState, type URLState } from './index';
import { corpora, runCorpus } from './lattice.test-utils';

const sandbox = vm.createContext({ decode: decodeURLState, search: '' });
const call = new vm.Script('decode(search)');

/**
 * decodeURLState, stopped after `ms`. A regression loops without yielding, so vitest's own timeout
 * never gets to fire; vm's timeout terminates whatever runs inside it, the decoder included. So a
 * regression fails within a second, before the loop has filled the heap.
 */
const decodeWithin = (search: string, ms = 1_000): URLState | null => {
  sandbox.search = search;
  return call.runInContext(sandbox, { timeout: ms });
};

/** The per-test timeout: the second guard after vm's. Generous, because the 5,179-input test runs
 * thousands of vm calls and took nearly 12 s under ci:local's parallel load; vm's 1 s
 * timeout still stops a regression at once. */
const TIMEOUT = 60_000;

/** A lattice body of `length` characters whose two widths are 0 (A). */
const AA = (length: number) => `AA${'B'.repeat(length - 2)}`;

describe('L1: both widths 0', () => {
  it('a 41-character body decodes to no point, as it always did', () => {
    expect(decodeURLState(`?t=pL${AA(41)}`)).toBeNull();
  });

  it.each([42, 43, 100, 10_000])(
    'a %i-character body returns at once, as 41 characters do',
    (n) => {
      expect(decodeWithin(`?t=pL${AA(n)}`)).toBeNull();
    },
    TIMEOUT,
  );

  it(
    'AA and then a real header and points: still no point',
    () => {
      // L3's second set as the encoder writes it, with its widths (BB) made AA.
      expect(decodeWithin('?t=pLAAAAAAUAQI)IAAAASAAAADAAAABFjM$YAAAAAAAAABCAAARAPAgAeAvAtA')).toBeNull();
    },
    TIMEOUT,
  );

  it(
    'AA and then other parameters: those decode, as they did after 41 characters',
    () => {
      const rest = '&v=51.5,-0.1,6&m=dark&sc=m';
      const state = { view: { lat: 51.5, lng: -0.1, zoom: 6 }, style: 'dark', scoring: 'midpoint' };
      expect(decodeURLState(`?t=pL${AA(41)}${rest}`)).toStrictEqual(state);
      for (const n of [42, 43, 100, 10_000]) expect(decodeWithin(`?t=pL${AA(n)}${rest}`)).toStrictEqual(state);
      expect(decodeWithin(`?f=i:mid-a&t=pL${AA(42)}&o=overlay-d`)).toStrictEqual({
        filter: { mode: 'i', mid: 'mid-a' },
        overlay: { mid: 'overlay-d' },
      });
    },
    TIMEOUT,
  );
});

describe('L2: a width character outside the alphabet takes width 5', () => {
  // A space (%20, or + in a query), %, é: none is in the alphabet, so DEC has no entry for it.
  const OUTSIDE = ['%20', '+', '%25', '%C3%A9'];

  // The lat width is outside, so lat is 5 characters as they are: ESZ,I is 141,500,000 µ° above
  // -90°, so 51.5°. The lng width is B (1), and its header (N 1,000,000, minK 180, rotation 0,
  // D 1) makes each lng character's index its degree: A 0, B 1, ; 75.
  it.each(OUTSIDE)('the lat width, %s', (c) => {
    expect(decodeURLState(`?t=pL${c}BACVJ)AAACcAAAAAAAAABESZ,IAESZ,IBESZ,I;`)).toStrictEqual({
      targets: {
        type: 'p',
        entries: [
          [51.5, 0],
          [51.5, 1],
          [51.5, 75],
        ],
      },
    });
  });

  // The same the other way round: lat width B with a header that makes each character's index its
  // degree (A 0, z 51, ; 75), and lng 5 characters as they are, FjM$Y being 2.25°.
  it.each(OUTSIDE)('the lng width, %s', (c) => {
    expect(decodeURLState(`?t=pLB${c}ACVJ)AAABOAAAAAAAAABAFjM$YzFjM$Y;FjM$Y`)).toStrictEqual({
      targets: {
        type: 'p',
        entries: [
          [0, 2.25],
          [51, 2.25],
          [75, 2.25],
        ],
      },
    });
  });
});

describe('L3: K·D exactly a power of 76', () => {
  /** Points at 51.5° plus these microdegrees of latitude, all at 2.25° E. */
  const points = (micro: number[]) => micro.map((m) => [(51_500_000 + m) / 1e6, 2.25]);
  /** What the decoder gives back for them: the same microdegrees, exactly. */
  const decoded = (micro: number[]) => micro.map((m) => [(141_500_000 + m) / 1e6 - 90, 2.25]);

  it('the search settles on K·D = 76: a latitude takes exactly one character', () => {
    // Stride N = 100 µ°: 4 blocks (K) with residues within 19 of each other (D), 4 × 19 = 76 = 76¹.
    // The packed values (block × 19 + residue) run 0 to 75, the last one `;`, so one character
    // holds each.
    const micro = [0, 18, 105, 111, 207, 300, 309, 318];
    const search = encodeURLState({ targets: { type: 'p', entries: points(micro) } });
    expect(search).toBe('?t=pLBBAAABYADQ$gAAAAAAAAATAAAABFjM$YAAAAAAAAABAASAYAeAtA5A!A;A');
    expect(decodeURLState(search)).toStrictEqual({ targets: { type: 'p', entries: decoded(micro) } });
  });

  it('the search meets K·D = 76, its target, and keeps looking', () => {
    // Stride 100 gives 4 × 19 = 76 again. The span is 318 µ°, 2 characters plain, so the search's
    // target is 76¹, and only a product below the target ends the search early. 76 doesn't, so it
    // goes on, to N = 20: 16 × 3 = 48.
    const micro = [0, 18, 100, 118, 200, 218, 300, 318];
    const search = encodeURLState({ targets: { type: 'p', entries: points(micro) } });
    expect(search).toBe('?t=pLBBAAAAUAQI)IAAAASAAAADAAAABFjM$YAAAAAAAAABCAAARAPAgAeAvAtA');
    expect(decodeURLState(search)).toStrictEqual({ targets: { type: 'p', entries: decoded(micro) } });
  });
});

// corpora() and runCorpus() run against url-state.ts before the fix: the terminating inputs as
// they are, the hanging ones cut to 41 characters (lattice.test-utils.ts).
const PINNED = {
  terminating: {
    digest: 'bgojkhdlkaboffdpemiopkjgbcgjbpcoiebpkjkfiofjicofpoaijbcjjpfjficm',
    counts: { inputs: 36_421, withTargets: 24_863, empty: 9_983, bothWidthsZero: 2_538, widthOutside: 6_054 },
  },
  hanging: {
    digest: 'ebcbmghhbieggjcfjijmbmhhijffngnoohlmaopjjegojifpifajeopieejbndeg',
    counts: { inputs: 5_179, withTargets: 0, empty: 3_155, bothWidthsZero: 5_179, widthOutside: 0 },
  },
};

describe('L4: the same as before the fix, on a generated corpus', () => {
  const { terminating, hanging } = corpora({ encodeURLState, decodeURLState });

  it(
    'every input that returned before decodes as it did',
    () => {
      expect(runCorpus(decodeURLState, terminating.inputs)).toStrictEqual(PINNED.terminating);
    },
    TIMEOUT,
  );

  it(
    'every input that never returned decodes as its cut to 41 characters did',
    () => {
      // Each under vm's timeout. After the first one that times out, the rest are skipped, so a
      // regression fails in a second rather than one per input.
      let stuck: string | null = null;
      const decode = (q: string) => {
        if (stuck !== null) return null;
        try {
          return decodeWithin(q);
        } catch (e) {
          stuck = q;
          throw e;
        }
      };
      const result = runCorpus(decode, hanging.inputs);
      expect(stuck).toBeNull();
      expect(result).toStrictEqual(PINNED.hanging);
    },
    TIMEOUT,
  );
});
