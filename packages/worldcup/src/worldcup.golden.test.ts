// The engine against its recording: the same generated cups give the same simulations, lotteries,
// analytics, tables, matchups, territory, Bribe Tracker verdicts, parsed CSVs, matches and distance
// rows, bit for bit (golden.test-utils.ts says how the digests were made, and what the verdicts
// that name the organiser hold).
import { afterAll, beforeAll, describe, it } from 'vitest';
import * as W from './index';
import { bribeCase, csvCases, digest, distanceRowsCase, engineCase, goldenCups, matchingCases, pinLocale } from './golden.test-utils';
import { digestGoldens } from '../../../tooling/vitest/digests.test-utils';

/**
 * The fixture's tables, as recorded: ENGINE, BRIBES, CSV and MATCHING (case → digest of its
 * canonical text) and DISTANCE_ROWS.
 */
const golden = digestGoldens(import.meta.url);

let unpin = () => {};
beforeAll(() => {
  unpin = pinLocale();
});
afterAll(() => unpin());

describe('the engine, against the recording', () => {
  const cups = goldenCups();
  it('covers every recorded cup', () => {
    golden.keys(
      cups.map((c) => c.name),
      'ENGINE',
    );
  });
  for (const [ci, cup] of cups.entries()) {
    it(cup.name, async () => {
      golden.check(digest(await engineCase(W, cup, ci)), 'ENGINE', cup.name);
    });
  }
});

describe('the Bribe Tracker, against the recording', () => {
  const cups = goldenCups();
  const names: string[] = [];
  for (const [variant, options] of [
    ['host-a', { organiser: 'host-a' }],
    ['the default', undefined],
  ] as const) {
    for (const [ci, cup] of cups.entries()) {
      const name = `${cup.name}, organiser: ${variant}`;
      names.push(name);
      it(name, async () => {
        golden.check(digest(await bribeCase(W, cup, ci, options)), 'BRIBES', name);
      });
    }
  }
  it('covers every recorded case', () => {
    golden.keys(names, 'BRIBES');
  });
});

describe('the CSV, the dates and the helpers, against the recording', () => {
  const cases = csvCases(W);
  it('covers every recorded case', () => {
    golden.keys(Object.keys(cases), 'CSV');
  });
  for (const [name, text] of Object.entries(cases)) {
    it(name, () => {
      golden.check(digest(text), 'CSV', name);
    });
  }
});

describe('roster matching, against the recording', () => {
  const cases = matchingCases(W);
  it('covers every recorded case', () => {
    golden.keys(Object.keys(cases), 'MATCHING');
  });
  for (const [name, text] of Object.entries(cases)) {
    it(name, () => {
      golden.check(digest(text), 'MATCHING', name);
    });
  }
});

it('builds the recorded distance rows (@tpg-kit/geo, no backend installed)', async () => {
  golden.check(digest(await distanceRowsCase(W)), 'DISTANCE_ROWS');
});
