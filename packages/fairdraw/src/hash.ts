/**
 * hash.ts — the single hashing primitive for the whole Fair Draw pipeline.
 *
 * Everything (spec commitment, seed derivation, the Expand.v1 byte stream, and
 * drand's `randomness = SHA-256(signature)`) hashes through this one function.
 *
 * We use @noble/hashes' SYNCHRONOUS SHA-256 rather than WebCrypto's async
 * `crypto.subtle.digest`. That's deliberate: TPG's generator runs synchronously
 * and does unbounded rejection sampling, so the randomness stream feeding it must
 * be synchronous too. A single sync primitive lets the entire host↔verifier
 * pipeline be one straight-line, reproducible computation.
 */

import { sha256 as nobleSha256 } from '@noble/hashes/sha2.js';

/** SHA-256 of a byte array. */
export function sha256(data: Uint8Array): Uint8Array {
  return nobleSha256(data);
}

/** UTF-8 encode a string to bytes. */
export function utf8(s: string): Uint8Array {
  return new TextEncoder().encode(s);
}

/** Lowercase hex of a byte array. */
export function bytesToHex(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i++) out += bytes[i].toString(16).padStart(2, '0');
  return out;
}

/** Parse a hex string (even length) to bytes. */
export function hexToBytes(hex: string): Uint8Array {
  const clean = hex.startsWith('0x') ? hex.slice(2) : hex;
  if (clean.length % 2 !== 0) throw new Error('Invalid hex string length');
  const bytes = new Uint8Array(clean.length / 2);
  for (let i = 0; i < bytes.length; i++) bytes[i] = parseInt(clean.substr(i * 2, 2), 16);
  return bytes;
}

/** Concatenate byte arrays into one. */
export function concatBytes(...arrs: Uint8Array[]): Uint8Array {
  const total = arrs.reduce((n, a) => n + a.length, 0);
  const out = new Uint8Array(total);
  let off = 0;
  for (const a of arrs) {
    out.set(a, off);
    off += a.length;
  }
  return out;
}
