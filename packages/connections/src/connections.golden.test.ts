// The engine against the recording: every section of golden.test-utils.ts's cases, case for
// case, bit for bit (that file says how the digests were made).
import { afterAll, beforeAll, describe, it } from 'vitest';
import { connectionsSections, pinLocale } from './golden.test-utils';
import * as M from './index';
import { digestGoldens } from '../../../tooling/vitest/digests.test-utils';

/** The fixture's GOLDEN: section → "<cases> <digest>". */
const golden = digestGoldens(import.meta.url);

let got: Record<string, string> = {};
let unpin = () => {};
beforeAll(async () => {
  unpin = pinLocale();
  got = await connectionsSections(M);
});
afterAll(() => unpin());

describe('the connections engine, against the recording', () => {
  it('covers every recorded section', () => {
    golden.check(got, 'GOLDEN');
  });
  for (const section of Object.keys(golden.pinned<Record<string, string>>('GOLDEN') ?? {})) {
    it(section, () => {
      golden.check(got[section], 'GOLDEN', section);
    });
  }
});
