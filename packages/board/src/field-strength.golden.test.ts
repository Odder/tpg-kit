// The field strength against its recording: every case in field-strength.golden.test-utils.ts
// (generated boards, demo pins and player sources) digests to its recorded digest. The player
// data and the prepare step are handed in as `players` and `prepare` (the test-utils file says
// how). Math.random is seeded per case and the default locale pinned to en-US.

import { afterAll, beforeAll, describe, it } from 'vitest';
import { pinDefaultLocale } from './default-locale.test-utils';
import { asOptions, fieldCases, runFieldCase } from './field-strength.golden.test-utils';
import * as board from './index';
import { digestGoldens } from '../../../tooling/vitest/digests.test-utils';

/** The fixture's GOLDEN: case → digest of runFieldCase, as recorded. */
const golden = digestGoldens(import.meta.url);

describe('the field strength, against the recording', () => {
  let unpin: () => void;
  beforeAll(() => {
    unpin = pinDefaultLocale();
  });
  afterAll(() => unpin());

  const cases = fieldCases();
  it('covers every recorded case', () => {
    golden.keys(
      cases.map((c) => c.name),
      'GOLDEN',
    );
  });
  for (const c of cases) {
    it(c.name, async () => {
      golden.check(await runFieldCase(board, asOptions, c), 'GOLDEN', c.name);
    });
  }
});
