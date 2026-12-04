// The games' pure parts against their recording. Every name, date, score, standings table and
// parsed sheet that golden.test-utils.ts's generated cases produce digests to the recorded digest
// for the same cases.
//
// Pinned so no machine changes the digests: the default locale (en-US, as the recording had:
// formatRoundDate prints with toLocaleDateString() and formatPoints with toLocaleString(), with
// no locale named) and the time zone (UTC, which formatRoundDate prints in).

import { afterAll, beforeAll, describe, it } from 'vitest';
import { pinDefaultLocale } from '../default-locale.test-utils';
import * as board from '../index';
import { gamesDigests, type GamesApi } from './golden.test-utils';
import { digestGoldens } from '../../../../tooling/vitest/digests.test-utils';

const golden = digestGoldens(import.meta.url);

const api: GamesApi = board;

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

describe('the games against the recording', () => {
  it('gives every batch of cases its recorded digest', () => {
    const digests = gamesDigests(api);
    golden.check(digests, 'PINNED');
  });
});
