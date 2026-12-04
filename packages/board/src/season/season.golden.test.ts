// The seasons against their recording. Every view, table and KML that golden.test-utils.ts's
// cases take from the stand-in season (eight seeds, and live cuts part-way through) digests to
// the recorded digest for the same cases.
//
// Pinned so no machine changes the digests: the default locale (en-US, as the recording had:
// fmtDay prints with toLocaleDateString() and the race and the grid break ties with
// localeCompare(), with no locale named) and the time zone (UTC, which fmtDay prints in).

import { afterAll, beforeAll, describe, it } from 'vitest';
import { pinDefaultLocale } from '../default-locale.test-utils';
import * as board from '../index';
import { seasonDigests, type SeasonApi } from './golden.test-utils';
import { digestGoldens } from '../../../../tooling/vitest/digests.test-utils';

const golden = digestGoldens(import.meta.url);

const api: SeasonApi = board;

let tz: string | undefined;
let restoreLocale: () => void;
beforeAll(() => {
  tz = process.env.TZ;
  process.env.TZ = 'UTC';
  restoreLocale = pinDefaultLocale();
});
afterAll(() => {
  restoreLocale();
  if (tz === undefined) delete process.env.TZ;
  else process.env.TZ = tz;
});

describe('the seasons against the recording', () => {
  it('gives every batch of cases its recorded digest', () => {
    const digests = seasonDigests(api);
    golden.check(digests, 'PINNED');
  });
});
