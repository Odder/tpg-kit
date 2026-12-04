// Challonge's page, who-am-I and the target pool against their recording (golden.test-utils.ts says
// how the digests were made). findMe is handed the overrides the recorded one read from storage; the
// pool is drawn with the OpenStreetMap maps installed, as the app's page does.
import { beforeAll, describe, it } from 'vitest';
import * as B from './index';
import { challongeCases, digest, findMeCases, installOsm, targetPoolCases } from './golden.test-utils';
import { digestGoldens } from '../../../tooling/vitest/digests.test-utils';

/**
 * The fixture's tables, the recording: CHALLONGE (case → digest of its canonical text), FIND_ME
 * (findMeCases's) and TARGET_POOL (pool → digest of its canonical text).
 */
const golden = digestGoldens(import.meta.url);

describe("parsing Challonge's module page, against its recording", () => {
  const cases = challongeCases(B);
  it('covers every recorded case', () => {
    golden.keys(Object.keys(cases), 'CHALLONGE');
  });
  for (const [name, text] of Object.entries(cases)) {
    it(name, () => {
      golden.check(digest(text), 'CHALLONGE', name);
    });
  }
});

it('finds the signed-in user as recorded, given the overrides the recording stored', () => {
  golden.check(digest(findMeCases(B.findMe)), 'FIND_ME');
});

describe('the target pool, against its recording', () => {
  beforeAll(() => installOsm());
  it('draws the same pools and draws the line in the same place', async () => {
    const cases = await targetPoolCases(B);
    golden.keys(Object.keys(cases), 'TARGET_POOL');
    for (const [name, text] of Object.entries(cases)) golden.check(digest(text), 'TARGET_POOL', name);
  });
});
