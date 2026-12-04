// describeContract: the plain-language list both verifiers show. The expected words are the
// recorded ones for the same settings (golden.test-utils.ts's DESCRIBE_CASES), under the en-US
// default locale (km() formats with toLocaleString). Country names come from the country list the
// app has loaded (targets' countriesLoaded()); with none, the keys show. Pinned as recorded,
// wording quirks included ("Steering away from 1,500 km 3 …").

import { registerCountryAreas, type CountryArea } from '@tpg-kit/targets';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { pinDefaultLocale } from './default-locale.test-utils';
import { DESCRIBE_CASES, DESCRIBE_COUNTRIES } from './golden.test-utils';
import { buildContract, describeContract } from './index';

const WITHOUT_A_LIST: Record<string, string[]> = {
  'one point': ['1 point placed in Whole world'],
  circles: ['3 circles placed in Whole world', 'Each circle has a 500 km radius'],
  'circles sized': ['2 circles placed in Whole world', 'Each circle has a 1,200 km radius', 'No two circles land within 0.5 km of each other'],
  'lines with every rule': [
    '3 lines placed in Land only',
    'Every line is between 500 km and 1,500 km long',
    'Each line crosses between 2 and 4 regions',
    'At least 50 km of each line runs over land',
    'Every line stays inside the area — never crossing open water',
    'No two lines cross each other',
    'No two lines land within 300 km of each other',
    'Every line lands within 2,000 km of a neighbour',
  ],
  'lines at least': ['4 lines placed in Whole world', 'Every line is at least 250 km long', 'Each line crosses at least 1 region'],
  'lines at most': ['4 lines placed in Water only', 'Every line is at most 900 km long', 'Each line crosses at most 1 region'],
  countries: ['4 points placed in FR, ES'],
  'many countries': ['4 points placed in FR, ES, JP +3 more'],
  'no countries': ['4 points placed in Countries (none selected)'],
  'custom named': ['4 points placed in shapes-a'],
  'custom unnamed': ['4 points placed outside Custom area'],
  'region sampling and bias': ['4 points placed in Land only', 'Every region is equally likely — not weighted by size', 'Weighted towards higher “gdp_usd”'],
  'own zones and carry-over': [
    '4 points placed in Whole world',
    'Avoiding 3 no-pick zones',
    'Steering away from 1,500 km 3 recent round targets',
    '2 regions switched off',
  ],
  'carry-over that blocks': ['4 points placed in Whole world', 'Staying at least 1,500 km from 1 recent round target'],
  'one carried target': ['4 points placed in Whole world', 'Steering away from 1,500 km 1 recent round target', '1 region switched off'],
};

/** What changes once a country list is loaded: the names. */
const WITH_A_LIST: Record<string, string[]> = {
  ...WITHOUT_A_LIST,
  countries: ['4 points placed in France, Spain'],
  'many countries': ['4 points placed in France, Spain, Japan +3 more'],
};

const describeAll = () =>
  Object.fromEntries(
    DESCRIBE_CASES.map(({ name, generation }) => [name, describeContract(buildContract({ drawTimeUtc: '2030-01-01T00:00:00Z', seed: 'note-a', generation }))]),
  );

let restoreLocale: () => void;
beforeAll(() => {
  restoreLocale = pinDefaultLocale();
});
afterAll(() => restoreLocale());

describe('describeContract', () => {
  it('says what a draw generates, in the recorded words, with the keys when no country list is loaded', () => {
    expect(describeAll()).toEqual(WITHOUT_A_LIST);
  });

  it('names the countries once the app has loaded its country list', () => {
    registerCountryAreas(DESCRIBE_COUNTRIES as CountryArea[]);
    expect(describeAll()).toEqual(WITH_A_LIST);
  });
});
