// The package scores like the recording. Every leaderboard, round outcome, set of standings,
// stat, ranking, formula result, explanation and name match in golden.test-utils.ts's corpus
// digests to the recorded value for the same cases. The recording stubbed the land check and
// pairingFormats to the same values; here they're the options the app passes.
//
// The recording ran under a default locale with Latin digits. rounds.ts formats a
// gauntlet's closest hit with toLocaleString() and no locale, and formats.ts breaks a group tie
// with localeCompare(), so the cases run with that default pinned to en-US
// (default-locale.test-utils.ts); otherwise a machine with other digits would change the digests.

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { pinDefaultLocale } from './default-locale.test-utils';
import { goldenCoverage, goldenDigests, type GoldenHooks } from './golden.test-utils';
import * as scoring from './index';
import { digestGoldens } from '../../../tooling/vitest/digests.test-utils';

const golden = digestGoldens(import.meta.url);

/** What the corpus exercised when it was recorded: the same counts here mean the same paths ran. */
const COVERAGE: Record<string, number> = {
  'leaderboards': 400,
  'rows': 1337,
  'warnings': 569,
  'landRead': 47,
  'reviewTerms': 46,
  'rulings': 216,
  'manualTies': 45,
  'competitions': 120,
  'eliminations': 207,
  'matches': 189,
  'errors': 0,
  'roundTrips': 33,
  'contextFiles': 43,
};

const hooks: GoldenHooks = {
  land: (isLand) => (isLand ? { isLand } : {}),
  pairingFormats: (on) => ({ pairingFormats: on }),
};

describe('scores, outcomes, standings and explanations match the recording', () => {
  let got: Record<string, string> = {};
  let coverage: Record<string, number> = {};
  let restore = (): void => {};

  beforeAll(() => {
    restore = pinDefaultLocale();
    got = goldenDigests(scoring, hooks);
    coverage = goldenCoverage(scoring, hooks);
  });

  afterAll(() => restore());

  it('runs every pinned case', () => {
    golden.check(got, 'PINNED');
  });

  it.each(Object.keys(golden.pinned<Record<string, string>>('PINNED') ?? {}))('%s', (name) => {
    golden.check(got[name], 'PINNED', name);
  });

  it('exercises what it did when recorded', () => {
    expect(coverage).toEqual(COVERAGE);
  });
});
