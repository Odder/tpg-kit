// The relays, with the fetch passed in. The digests are a recording of a reference drand.ts and
// contract.ts with the same fake relay network installed as the global fetch
// (golden.test-utils.ts): the URLs asked, in order, agreement and its
// failures, the randomness derived from a signature, fetchContractBeacon's progress over windows
// of 1 to 25 rounds, and fetchRoundWithWait on a fake clock.

import { afterEach, describe, expect, it, vi } from 'vitest';
import { type FetchApi, type Fetcher, drandSection, relayNetwork, relaySignature } from './golden.test-utils';
import * as fairdraw from './index';

const PINNED = {
  rounds: 'njkkolgoljpafaacnempienanhhcdlbejkfeapjbbofcnnglhigplbafhofhhkdd',
  beacons: 'opcmpanocolphmfpnfbhnodpbmpihfoibhhomahjebknikdomifnonbmalehnkag',
  waits: 'hpgkbpdgmdbonfckjbecippfjaloakepliieagglhpgpldfklfnjnehlkhjcjlgk',
};

/** The network calls, with the fetch as the option the package takes. */
const net: FetchApi = {
  fetchRound: (round, options, fetch) => fairdraw.fetchRound(round, { ...options, fetch }),
  fetchRoundWithWait: (round, options, fetch) => fairdraw.fetchRoundWithWait(round, { ...options, fetch }),
  fetchContractBeacon: (contract, opts, fetch) => fairdraw.fetchContractBeacon(contract, { ...opts, fetch }),
};

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('the relays, against their recording', () => {
  it('asks the same URLs and agrees, fails, waits and reports progress the same way', async () => {
    // The package never reaches for the global fetch.
    vi.stubGlobal('fetch', () => {
      throw new Error('the global fetch was used');
    });
    expect(await drandSection(fairdraw, net)).toEqual(PINNED);
  });
});

describe('the fetch that comes in', () => {
  it('is called with the round URL alone, and not as a method of the options', async () => {
    const seen: { url: string; self: unknown; args: number }[] = [];
    const { fetch: answer } = relayNetwork(fairdraw);
    const fetch = function (this: unknown, ...args: string[]) {
      // A browser's window.fetch throws "Illegal invocation" when called on another object.
      seen.push({ url: args[0], self: this, args: args.length });
      return answer(args[0]);
    } as Fetcher;
    const result = await fairdraw.fetchRound(42, { fetch, relays: ['https://ok-1.example.invalid/', 'https://ok-2.example.invalid'] });
    expect(seen).toEqual([
      { url: `https://ok-1.example.invalid/v2/chains/${fairdraw.QUICKNET.chainHash}/rounds/42`, self: undefined, args: 1 },
      { url: `https://ok-2.example.invalid/v2/chains/${fairdraw.QUICKNET.chainHash}/rounds/42`, self: undefined, args: 1 },
    ]);
    expect(result.round.randomness).toBe(fairdraw.bytesToHex(fairdraw.sha256(fairdraw.hexToBytes(relaySignature(fairdraw, 42)))));
    expect(result.matchingRelays).toEqual(['https://ok-1.example.invalid/', 'https://ok-2.example.invalid']);
  });

  it('reaches every round of a window through fetchContractBeacon, on the default relays', async () => {
    const { fetch, calls } = relayNetwork(fairdraw);
    const c = fairdraw.buildContract({
      drawTimeUtc: '2030-01-01T00:00:00.000Z',
      seed: 'note-a',
      generation: { area: 'world', countryCodes: [], customGeoJson: '', customGeoJsonName: '', targetMode: 'point', targetCount: 12, minSeparationKm: 0 },
    });
    const rounds = fairdraw.contractRounds(c);
    const beacon = await fairdraw.fetchContractBeacon(c, { fetch });
    expect(beacon.rounds).toEqual(rounds);
    expect(calls).toHaveLength(rounds.length * fairdraw.DEFAULT_RELAYS.length);
    expect(beacon.relays).toEqual(fairdraw.DEFAULT_RELAYS);
  });
});
