// Fair Draw's seeded stream for the generator's tests, without @tpg-kit/fairdraw (which depends on
// this package): createSeededRng, sha256 and utf8 as Fair Draw defines them, with Node's SHA-256
// in place of @noble/hashes' (the same function).
// Expand.v1: block(i) = SHA-256(seed || uint32_be(i)), blocks concatenated; a float reads 7 bytes and
// keeps the top 53 bits, over 2^53.

import { createHash } from 'node:crypto';

export function sha256(data: Uint8Array): Uint8Array {
  return new Uint8Array(createHash('sha256').update(data).digest());
}

export function utf8(s: string): Uint8Array {
  return new TextEncoder().encode(s);
}

export function createSeededRng(seed: Uint8Array): () => number {
  if (seed.length === 0 || seed.length % 32 !== 0) {
    throw new Error('Seed must be a non-empty multiple of 32 bytes (32, 64, 96, ...)');
  }
  let block = 0;
  let buffer = new Uint8Array(0);
  let offset = 0;
  const read = (n: number): Uint8Array => {
    if (buffer.length - offset < n) {
      const rest = buffer.slice(offset);
      const blocks = Math.ceil((n - rest.length) / 32);
      const next = new Uint8Array(rest.length + blocks * 32);
      next.set(rest, 0);
      for (let i = 0; i < blocks; i++) {
        const input = new Uint8Array(seed.length + 4);
        input.set(seed, 0);
        new DataView(input.buffer).setUint32(seed.length, block++ >>> 0, false);
        next.set(sha256(input), rest.length + i * 32);
      }
      buffer = next;
      offset = 0;
    }
    const out = buffer.slice(offset, offset + n);
    offset += n;
    return out;
  };
  return () => {
    const bytes = read(7);
    let bits = 0n;
    for (let i = 0; i < 7; i++) bits = (bits << 8n) | BigInt(bytes[i]);
    return Number(bits >> 3n) / 2 ** 53;
  };
}
