// End to end on the real map: real-shaped rounds (every generation field a host's settings carry,
// carry-over resolved into discourage zones) from commit to verification. Build and hash, the
// Worker's store and fetch (JSON both ways), the round rule, the beacon fetched from the relays
// and pasted by hand, the seed, the host's targets and the verifier's, on @tpg-kit/geodata's
// countries-10m.geojson (the version contracts pin). The digests are a recording of a reference
// Fair Draw over the same file (golden.test-utils.ts), under the en-US default locale: the rounds
// are built as the recording built them (tpg-gen.v4). The same rounds as v5 contracts have their
// own pins, from this package.

import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { COUNTRIES_VERSION, setBoundariesLoader } from '@tpg-kit/targets';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { pinDefaultLocale } from './default-locale.test-utils';
import { type FetchApi, REPLAY_ROUNDS, replaySection, V5 } from './golden.test-utils';
import * as fairdraw from './index';

const PINNED: Record<string, string> = {
  'land lines': 'apfhnedjbjilgcnkbaocalnflfeemkagfbebdgddkaenkppfknnhcjjdmeojajhf',
  'countries points': 'lkhcbciobhjilmodeikabmbgnnnbjgbahdhpekbaliomeffglpfmmdmenlamkjpa',
  'water circles': 'foibcenijanipfpfnacbehkpebnngbeaieokbicpodomhgdemlknlckhomenphja',
  'world big round': 'apnokchfieikfjdegbmhelfjifdehnojkgcdabmojaheiipbokfgilingnglmgbj',
};

const PINNED_V5: Record<string, string> = {
  'land lines': 'dmojclmahmljflkdlfmcnelaodpigekklhendbhogifjhhpadahnoakjehnkhoeg',
  'countries points': 'kjcolhghmejkhcfjejagkjgiinmgcpfdndenanaakfkngpnoeedaibpdeedgcmmb',
  'water circles': 'epjikpgchjgeiclghjlhapolaenjdoakjggphgmeaedlmkhcffcohkcdlhonndeg',
  'world big round': 'amcepmeghbdbbgafjhlpghekecmmpkckgojkheammopjooioadiieahjfgkakken',
};

const file = readFileSync(new URL('../node_modules/@tpg-kit/geodata/data/countries-10m.geojson', import.meta.url));

const net: FetchApi = {
  fetchRound: (round, options, fetch) => fairdraw.fetchRound(round, { ...options, fetch }),
  fetchRoundWithWait: (round, options, fetch) => fairdraw.fetchRoundWithWait(round, { ...options, fetch }),
  fetchContractBeacon: (contract, opts, fetch) => fairdraw.fetchContractBeacon(contract, { ...opts, fetch }),
};

let restoreLocale: () => void;
beforeAll(() => {
  restoreLocale = pinDefaultLocale();
  setBoundariesLoader(async () => JSON.parse(file.toString('utf8')));
});
afterAll(() => {
  setBoundariesLoader(null);
  restoreLocale();
});

describe('a round from commit to verification, on the real map', () => {
  it('draws on the dataset version contracts pin', () => {
    const version = createHash('sha1').update(file).digest('hex').slice(0, 8);
    expect(version).toBe(COUNTRIES_VERSION);
    const c = fairdraw.buildContract({ drawTimeUtc: REPLAY_ROUNDS[0].drawTimeUtc, seed: REPLAY_ROUNDS[0].seed, generation: REPLAY_ROUNDS[0].generation });
    expect(c.dataset.countriesVersion).toBe(version);
  });

  it('verifies every round, and gives what the recording gave', async () => {
    const { digests, checks } = await replaySection(fairdraw, net);
    for (const [name, c] of Object.entries(checks)) {
      expect({ name, ...c }).toEqual({
        name,
        storedUnchanged: true,
        hashVerifies: true,
        anchorIsCommitted: true,
        roundRuleHolds: true,
        pastedEqualsFetched: true,
        verifierDrawsHostTargets: true,
        pinsDataset: true,
      });
    }
    expect(digests).toEqual(PINNED);
  });

  it('verifies every round as a v5 contract too', async () => {
    const { digests, checks } = await replaySection(fairdraw, net, V5);
    for (const [name, c] of Object.entries(checks)) {
      expect({ name, ...c }).toEqual({
        name,
        storedUnchanged: true,
        hashVerifies: true,
        anchorIsCommitted: true,
        roundRuleHolds: true,
        pastedEqualsFetched: true,
        verifierDrawsHostTargets: true,
        pinsDataset: true,
      });
    }
    expect(digests).toEqual(PINNED_V5);
  });
});
