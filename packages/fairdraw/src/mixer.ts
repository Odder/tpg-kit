/**
 * mixer.ts — DeriveSeed: blend the commitment, the host's note, and the public
 * beacon randomness into one 32-byte seed. Vendored from the FairDraw POC (made
 * synchronous via hash.ts).
 *
 *   derivedSeed = SHA-256(domainSep || 0x00 || specHash || 0x00 || seed || 0x00 || beaconRandomness)
 *
 * The domain separator + null-byte separators prevent cross-protocol collisions:
 * the same drand round used by another app with different semantics won't yield
 * the same seed.
 */

import { sha256, utf8, concatBytes } from './hash';

/** Domain separator for the TPG Fair Draw protocol. */
export const DOMAIN_SEP = 'TPG-FairDraw v1';

const SEP = new Uint8Array([0x00]);

/**
 * Derive the 32-byte seed from one beacon round.
 * @param specHash 32-byte SHA-256 of the canonical contract (the commitment)
 * @param seed the host's note string
 * @param beaconRandomness 32-byte randomness from the drand round
 */
export function deriveSeed(specHash: Uint8Array, seed: string, beaconRandomness: Uint8Array, domainSep: string = DOMAIN_SEP): Uint8Array {
  return sha256(concatBytes(utf8(domainSep), SEP, specHash, SEP, utf8(seed), SEP, beaconRandomness));
}

/**
 * Derive a seed from one or more beacon rounds. TPG always uses a single round
 * (one 256-bit seed drives an unbounded Expand.v1 stream), but multi-round is
 * kept for parity with the POC: each round derives an independent seed, all
 * concatenated (32 * N bytes).
 */
export function deriveMultiRoundSeed(specHash: Uint8Array, seed: string, beaconRandomnessArray: Uint8Array[], domainSep: string = DOMAIN_SEP): Uint8Array {
  if (beaconRandomnessArray.length === 0) {
    throw new Error('beaconRandomnessArray must have at least one element');
  }
  if (beaconRandomnessArray.length === 1) {
    return deriveSeed(specHash, seed, beaconRandomnessArray[0], domainSep);
  }
  return concatBytes(...beaconRandomnessArray.map((b) => deriveSeed(specHash, seed, b, domainSep)));
}
