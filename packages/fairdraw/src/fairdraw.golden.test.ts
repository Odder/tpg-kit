// The equivalence test: every section of golden.test-utils.ts over this package, against recorded
// digests (the same runners over a reference implementation; see that file's header). Canonical
// JSON, contract hashes, the Expand.v1 stream, the mixer, the round maths, pasted beacons,
// descriptions and the drawn targets of every case under every algorithm. A published draw
// verifies forever, so none of these may change. The runners build those contracts as the
// recording did (tpg-gen.v4, its ALGO_VERSION), and the rounds section records the version
// constants as the recording had them; the live ones are asserted on their own below.
//
// tpg-gen.v5's pins (PINNED_V5) come from this package, not the recording: the same runners,
// with v5 contracts.
//
// Natural Earth draws read the synthetic fixture through targets' boundaries loader. The default
// locale is pinned to en-US, which the Natural Earth order and
// the descriptions depend on (default-locale.test-utils.ts).

import { setBoundariesLoader } from '@tpg-kit/targets';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { pinDefaultLocale } from './default-locale.test-utils';
import {
  ALGOS,
  DRAW_CASES,
  NATURAL_EARTH,
  beaconSection,
  contractsSection,
  describeSection,
  drawCase,
  hashSection,
  jcsSection,
  mixerSection,
  roundsSection,
  streamSection,
  unknownAlgoCase,
  V5,
} from './golden.test-utils';
import * as fairdraw from './index';
import { digestGoldens } from '../../../tooling/vitest/digests.test-utils';

// The fixture's tables: PINNED (a digest per section), PINNED_DRAWS (one per draw case, under every
// algorithm) and PINNED_V5 (v5 contracts: the contracts section and every draw case, under v5 only).
const golden = digestGoldens(import.meta.url);

let restoreLocale: () => void;
beforeAll(() => {
  restoreLocale = pinDefaultLocale();
  setBoundariesLoader(async () => structuredClone(NATURAL_EARTH));
});
afterAll(() => {
  setBoundariesLoader(null);
  restoreLocale();
});

describe('Fair Draw, against its recording', () => {
  it('canonicalizes every value as RFC 8785 did (edge numbers, key order, Unicode, errors)', () => {
    golden.check(jcsSection(fairdraw), 'PINNED', 'jcs');
  });
  it('hashes, encodes and converts bytes as recorded', () => {
    golden.check(hashSection(fairdraw), 'PINNED', 'hash');
  });
  it('expands every seed into the same byte stream and floats, and refuses the same seeds', () => {
    golden.check(streamSection(fairdraw), 'PINNED', 'stream');
  });
  it('derives the same seed for every label, domain separator and round count', () => {
    golden.check(mixerSection(fairdraw), 'PINNED', 'mixer');
  });
  it('does the same round maths on quicknet and another chain', () => {
    golden.check(roundsSection(fairdraw), 'PINNED', 'rounds');
  });
  it('reads the same randomness from every pasted round, and builds the same URLs', () => {
    golden.check(beaconSection(fairdraw), 'PINNED', 'beacon');
  });
  it('builds every contract to the same canonical JSON, hash, rounds and seed', () => {
    golden.check(contractsSection(fairdraw), 'PINNED', 'contracts');
  });
  it('describes every contract in the same words', () => {
    golden.check(describeSection(fairdraw), 'PINNED', 'describe');
  });
  it('pins a draw for every case', () => {
    golden.keys([...DRAW_CASES.map((c) => c.name), 'unknown algo'], 'PINNED_DRAWS');
  });
  it.each(DRAW_CASES.map((c, i) => [c.name, i] as const))('draws the same targets under every algorithm: %s', async (name, i) => {
    golden.check(await drawCase(fairdraw, i), 'PINNED_DRAWS', name);
  });
  it('refuses a contract whose algorithm it does not know, in the same words', async () => {
    golden.check(await unknownAlgoCase(fairdraw), 'PINNED_DRAWS', 'unknown algo');
  });
});

describe('Fair Draw v5: the Natural Earth file order', () => {
  it('writes v5 into new contracts and knows every older version', () => {
    expect(fairdraw.ALGO_VERSION).toBe(V5);
    expect(fairdraw.KNOWN_ALGO_VERSIONS).toEqual([...ALGOS, V5]);
    expect(fairdraw.buildContract({ drawTimeUtc: '2030-01-01T00:00:00Z', seed: 'note-a', generation: DRAW_CASES[0].generation }).algo).toBe(V5);
  });
  it('builds every contract as v5 to the pinned canonical JSON, hash, rounds and seed', () => {
    golden.check(contractsSection(fairdraw, V5), 'PINNED_V5', 'contracts');
  });
  it('pins a v5 draw for every case', () => {
    golden.keys(
      DRAW_CASES.map((c) => c.name),
      'PINNED_V5',
      'draws',
    );
  });
  it.each(DRAW_CASES.map((c, i) => [c.name, i] as const))('draws the pinned targets under v5: %s', async (name, i) => {
    golden.check(await drawCase(fairdraw, i, [V5]), 'PINNED_V5', 'draws', name);
  });
});
