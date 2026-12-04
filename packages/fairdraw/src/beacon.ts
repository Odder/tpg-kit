/**
 * beacon.ts — helpers for the "paste the drand round yourself" (airgap / offline)
 * flow. The drand v2 API returns `{ round, signature }` with NO `randomness`
 * field (for quicknet, randomness = SHA-256(signature)), so a verifier who can't
 * fetch automatically needs a forgiving way to turn whatever they pasted into
 * the 32-byte round randomness.
 */

import { sha256, bytesToHex, hexToBytes } from './hash';
import { QUICKNET } from './drand';

/** The public URL for a round on a relay (defaults to api.drand.sh). */
export function roundUrl(round: number, relay = 'https://api.drand.sh', chainHash = QUICKNET.chainHash): string {
  return `${relay.replace(/\/$/, '')}/v2/chains/${chainHash}/rounds/${round}`;
}

/** randomness = SHA-256(signature), for unchained beacons like quicknet. */
function randomnessFromSignature(sigHex: string): string {
  return bytesToHex(sha256(hexToBytes(sigHex)));
}

/**
 * Forgivingly pull the 64-hex round randomness out of whatever the user pasted:
 *  - the whole round JSON (`{ "round":…, "signature":"…" }` or with `randomness`),
 *  - a bare signature (96 hex), or
 *  - the randomness itself (64 hex).
 * Returns the lowercase 64-hex randomness, or null if nothing usable is found.
 */
export function extractRandomness(input: string): string | null {
  const t = (input ?? '').trim();
  if (!t) return null;

  // JSON round object (what the drand link shows).
  if (t.startsWith('{') || /["{}:]/.test(t)) {
    try {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const j: any = JSON.parse(t);
      const r = typeof j?.randomness === 'string' ? j.randomness.trim() : '';
      if (/^[0-9a-fA-F]{64}$/.test(r)) return r.toLowerCase();
      const s = typeof j?.signature === 'string' ? j.signature.trim() : '';
      if (/^[0-9a-fA-F]{96}$/.test(s)) return randomnessFromSignature(s.toLowerCase());
    } catch {
      /* fall through — maybe it was bare hex after all */
    }
    return null;
  }

  // Bare hex: randomness (64) or a G1 signature (96). Only whitespace is stripped
  // so we never silently concatenate hex out of a malformed blob.
  const hex = t.toLowerCase().replace(/^0x/, '').replace(/\s+/g, '');
  if (/^[0-9a-f]{64}$/.test(hex)) return hex;
  if (/^[0-9a-f]{96}$/.test(hex)) return randomnessFromSignature(hex);
  return null;
}
