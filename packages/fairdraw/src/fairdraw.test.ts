import { describe, it, expect } from 'vitest';
import { sha256, bytesToHex, hexToBytes, concatBytes, utf8 } from './hash';
import { canonicalize } from './jcs';
import { createStream } from './expand';
import { createSeededRng } from './rng';
import { deriveSeed } from './mixer';
import {
  buildContract,
  contractHash,
  deriveContractSeed,
  runContract,
  contractRounds,
  contractAnchorRound,
  beaconReadyTime,
  requiredRounds,
  estimateEntropyBits,
} from './contract';
import { timeToRound, roundToTime, verifyRoundForTime, QUICKNET } from './drand';
import { extractRandomness } from './beacon';
import type { GenerationSettings } from '@tpg-kit/targets';

const gen = (o: Partial<GenerationSettings> = {}): GenerationSettings => ({
  area: 'world',
  countryCodes: [],
  customGeoJson: '',
  customGeoJsonName: '',
  targetMode: 'point',
  targetCount: 1,
  minSeparationKm: 0,
  ...o,
});

describe('hash primitives', () => {
  it('SHA-256 matches a known vector', () => {
    expect(bytesToHex(sha256(new Uint8Array([1, 2, 3])))).toBe('039058c6f2c0cb492c533b0a4d14ef77cc0f78abccced5287d84a1a2011cfb81');
  });
  it('hex round-trips', () => {
    const b = sha256(utf8('hello'));
    expect(hexToBytes(bytesToHex(b))).toEqual(b);
  });
});

describe('jcs canonicalization', () => {
  it('sorts keys so order does not affect the bytes', () => {
    expect(canonicalize({ b: 2, a: 1 })).toBe(canonicalize({ a: 1, b: 2 }));
    expect(canonicalize({ a: 1, b: 2 })).toBe('{"a":1,"b":2}');
  });
  it('drops undefined and collapses -0', () => {
    expect(canonicalize({ a: 1, b: undefined })).toBe('{"a":1}');
    expect(canonicalize(-0)).toBe('0');
  });
});

describe('Expand.v1 byte stream', () => {
  it('block(0) equals SHA-256(seed || uint32_be(0))', () => {
    const seed = sha256(utf8('seed')); // 32 bytes
    const stream = createStream(seed);
    const first32 = stream.read(32);
    const expected = sha256(concatBytes(seed, new Uint8Array([0, 0, 0, 0])));
    expect(first32).toEqual(expected);
  });
  it('is deterministic and yields floats in [0,1)', () => {
    const seed = sha256(utf8('seed'));
    const a = createSeededRng(seed);
    const b = createSeededRng(seed);
    for (let i = 0; i < 100; i++) {
      const x = a();
      expect(x).toBeGreaterThanOrEqual(0);
      expect(x).toBeLessThan(1);
      expect(b()).toBe(x);
    }
  });
  it('rejects a seed that is not a multiple of 32 bytes', () => {
    expect(() => createStream(new Uint8Array(10))).toThrow();
  });
});

describe('drand round math', () => {
  it('round 1 is genesis; round rule is first at-or-after', () => {
    expect(timeToRound(QUICKNET.genesisTime, QUICKNET)).toBe(1);
    const t = QUICKNET.genesisTime + 10 * QUICKNET.period + 1; // mid-round
    const r = timeToRound(t, QUICKNET);
    expect(roundToTime(r, QUICKNET)).toBeGreaterThanOrEqual(t);
    expect(verifyRoundForTime(r, t, QUICKNET).valid).toBe(true);
    expect(verifyRoundForTime(r + 1, t, QUICKNET).valid).toBe(false);
  });
});

describe('mixer / seed derivation', () => {
  it('is deterministic and separated by domain', () => {
    const specHash = sha256(utf8('spec'));
    const beacon = sha256(utf8('beacon'));
    const s1 = deriveSeed(specHash, 'note', beacon);
    const s2 = deriveSeed(specHash, 'note', beacon);
    expect(s1).toEqual(s2);
    expect(s1.length).toBe(32);
    expect(deriveSeed(specHash, 'note', beacon, 'other')).not.toEqual(s1);
  });
});

describe('extractRandomness (manual beacon paste)', () => {
  const sig = 'a0ed66451bb6fe6ab626cac2bbbe4bea66e70e8fc7f6bd1138aef8a1e0cab8a9d6f0c2b240e24f54be805c31fd719c13';
  // randomness = SHA-256(signature bytes)
  const expected = bytesToHex(sha256(hexToBytes(sig)));

  it('computes randomness from a pasted drand round JSON (signature only)', () => {
    expect(extractRandomness(`{"round":29168212,"signature":"${sig}"}`)).toBe(expected);
  });
  it('accepts a JSON that already carries randomness', () => {
    const r = bytesToHex(sha256(utf8('x')));
    expect(extractRandomness(`{"round":1,"randomness":"${r}"}`)).toBe(r);
  });
  it('accepts a bare signature (96 hex) and a bare randomness (64 hex)', () => {
    expect(extractRandomness(sig)).toBe(expected);
    const r = bytesToHex(sha256(utf8('y')));
    expect(extractRandomness(`  0x${r.toUpperCase()}  `)).toBe(r);
  });
  it('returns null for junk or partial input', () => {
    expect(extractRandomness('')).toBeNull();
    expect(extractRandomness('not hex at all')).toBeNull();
    expect(extractRandomness('{"round":5}')).toBeNull();
    expect(extractRandomness('abcdef')).toBeNull();
  });
});

describe('contract', () => {
  const drawTimeUtc = '2030-01-01T00:00:00.000Z';

  it('hash is stable regardless of settings key order', () => {
    const a = buildContract({ drawTimeUtc, seed: 'r1', generation: gen({ targetCount: 5, minSeparationKm: 100 }) });
    const b = buildContract({ drawTimeUtc, seed: 'r1', generation: gen({ minSeparationKm: 100, targetCount: 5 }) });
    expect(contractHash(a).hex).toBe(contractHash(b).hex);
  });

  it('any changed input changes the commitment', () => {
    const base = contractHash(buildContract({ drawTimeUtc, seed: 'r1', generation: gen({ targetCount: 5 }) })).hex;
    const seedChanged = contractHash(buildContract({ drawTimeUtc, seed: 'r2', generation: gen({ targetCount: 5 }) })).hex;
    const countChanged = contractHash(buildContract({ drawTimeUtc, seed: 'r1', generation: gen({ targetCount: 6 }) })).hex;
    const timeChanged = contractHash(buildContract({ drawTimeUtc: '2030-01-01T00:00:03.000Z', seed: 'r1', generation: gen({ targetCount: 5 }) })).hex;
    expect(new Set([base, seedChanged, countChanged, timeChanged]).size).toBe(4);
  });

  it('resolves to the first round at or after the draw time', () => {
    const c = buildContract({ drawTimeUtc, seed: 'r1', generation: gen() });
    const [round] = contractRounds(c);
    const drawUnix = Math.floor(new Date(drawTimeUtc).getTime() / 1000);
    expect(verifyRoundForTime(round, drawUnix).valid).toBe(true);
  });

  it('runContract reproduces identical targets from the same beacon', async () => {
    const c = buildContract({ drawTimeUtc, seed: 'r1', generation: gen({ targetCount: 15, minSeparationKm: 150 }) });
    const beacon = bytesToHex(sha256(utf8('round-randomness')));
    const a = await runContract(c, beacon);
    const b = await runContract(c, beacon);
    expect(b.map((t) => [t.coord.lat, t.coord.lng])).toEqual(a.map((t) => [t.coord.lat, t.coord.lng]));
  });

  it('different beacon randomness → different targets', async () => {
    const c = buildContract({ drawTimeUtc, seed: 'r1', generation: gen({ targetCount: 15 }) });
    const a = await runContract(c, bytesToHex(sha256(utf8('beacon-A'))));
    const b = await runContract(c, bytesToHex(sha256(utf8('beacon-B'))));
    expect(b.map((t) => [t.coord.lat, t.coord.lng])).not.toEqual(a.map((t) => [t.coord.lat, t.coord.lng]));
  });

  it('deriveContractSeed is 32 bytes for a single round', () => {
    const c = buildContract({ drawTimeUtc, seed: 'r1', generation: gen() });
    expect(deriveContractSeed(c, bytesToHex(sha256(utf8('b')))).length).toBe(32);
  });
});

describe('entropy sizing (multi-round)', () => {
  it('a small draw needs a single round', () => {
    expect(requiredRounds(gen({ targetMode: 'point', targetCount: 1 }))).toBe(1);
    expect(requiredRounds(gen({ targetMode: 'point', targetCount: 2 }))).toBe(1);
  });

  it('30 endpoint-lines need several rounds', () => {
    const g = gen({ targetMode: 'line', lineAnchor: 'endpoints', targetCount: 30 });
    // 30 lines × 212 bits = 6360 bits → ceil(6360/256) = 25 rounds
    expect(estimateEntropyBits(g)).toBe(30 * 212);
    expect(requiredRounds(g)).toBe(25);
  });

  it('buildContract bakes the computed round count into the contract', () => {
    const c = buildContract({
      drawTimeUtc: '2030-01-01T00:00:00.000Z',
      seed: 's',
      generation: gen({ targetMode: 'line', lineAnchor: 'endpoints', targetCount: 30 }),
    });
    expect(c.target.roundCount).toBe(25);
    expect(contractRounds(c)).toHaveLength(25);
    // consecutive from the first round
    const rs = contractRounds(c);
    expect(rs[1]).toBe(rs[0] + 1);
    expect(rs[24]).toBe(rs[0] + 24);
  });

  it('anchors the window at the draw time — the LAST round is the draw-time round', () => {
    const drawTimeUtc = '2030-01-01T00:00:00.000Z';
    const drawUnix = Math.floor(Date.parse(drawTimeUtc) / 1000);
    const c = buildContract({ drawTimeUtc, seed: 's', generation: gen({ targetMode: 'line', lineAnchor: 'endpoints', targetCount: 30 }) });
    const rs = contractRounds(c);
    const anchor = rs[rs.length - 1];
    // The anchor is the round at/after the draw time; earlier rounds precede it.
    expect(anchor).toBe(timeToRound(drawUnix, QUICKNET));
    expect(contractAnchorRound(c)).toBe(anchor);
    expect(verifyRoundForTime(anchor, drawUnix, QUICKNET).valid).toBe(true);
    expect(rs[0]).toBe(anchor - 24);
    // The draw completes AT the draw time (the anchor round), not rounds later.
    expect(beaconReadyTime(c, QUICKNET)).toBe(roundToTime(anchor, QUICKNET));
  });

  it('a multi-round seed is 32 bytes per round and reproduces deterministically', async () => {
    const c = buildContract({
      drawTimeUtc: '2030-01-01T00:00:00.000Z',
      seed: 's',
      generation: gen({ targetMode: 'line', lineAnchor: 'endpoints', targetCount: 30 }),
    });
    const beacons = contractRounds(c).map((_, i) => bytesToHex(sha256(utf8(`round-${i}`))));
    expect(deriveContractSeed(c, beacons).length).toBe(32 * 25);
    const a = await runContract(c, beacons);
    const b = await runContract(c, beacons);
    expect(a).toHaveLength(30);
    expect(b.map((t) => [t.coord.lat, t.coord.lng, t.lineEnd?.lat, t.lineEnd?.lng])).toEqual(
      a.map((t) => [t.coord.lat, t.coord.lng, t.lineEnd?.lat, t.lineEnd?.lng]),
    );
  });
});
