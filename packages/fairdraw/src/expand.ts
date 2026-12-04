/**
 * expand.ts — Expand.v1: an unlimited pseudorandom byte stream from a seed.
 *
 * Vendored from the FairDraw POC, made synchronous (see hash.ts for why).
 * Counter mode with SHA-256:  block(i) = SHA-256(seed || uint32_be(i))
 * Blocks are concatenated on demand: block(0) || block(1) || block(2) ...
 *
 * The seed is 32 bytes for a single drand round (32 * N for multi-round, which
 * TPG never uses — one round seeds an effectively infinite stream).
 */

import { sha256 } from './hash';

export class ByteStream {
  private readonly seed: Uint8Array;
  private blockIndex = 0;
  private buffer = new Uint8Array(0);
  private bufferOffset = 0;

  constructor(seed: Uint8Array) {
    if (seed.length === 0 || seed.length % 32 !== 0) {
      throw new Error('Seed must be a non-empty multiple of 32 bytes (32, 64, 96, ...)');
    }
    this.seed = seed;
  }

  /** block(i) = SHA-256(seed || uint32_be(i)). */
  private generateBlock(index: number): Uint8Array {
    const input = new Uint8Array(this.seed.length + 4);
    input.set(this.seed, 0);
    new DataView(input.buffer).setUint32(this.seed.length, index >>> 0, false); // big-endian
    return sha256(input);
  }

  /** Ensure the buffer holds at least n unread bytes, generating blocks as needed. */
  private ensureBytes(n: number): void {
    const available = this.buffer.length - this.bufferOffset;
    if (available >= n) return;
    const blocksNeeded = Math.ceil((n - available) / 32);
    const remaining = this.buffer.slice(this.bufferOffset);
    const next = new Uint8Array(remaining.length + blocksNeeded * 32);
    next.set(remaining, 0);
    let offset = remaining.length;
    for (let i = 0; i < blocksNeeded; i++) {
      next.set(this.generateBlock(this.blockIndex++), offset);
      offset += 32;
    }
    this.buffer = next;
    this.bufferOffset = 0;
  }

  /** Read n bytes from the stream. */
  read(n: number): Uint8Array {
    this.ensureBytes(n);
    const out = this.buffer.slice(this.bufferOffset, this.bufferOffset + n);
    this.bufferOffset += n;
    return out;
  }

  /**
   * A 53-bit uniform float in [0, 1) — reads 7 bytes (56 bits) and keeps the top
   * 53 (a full double-precision mantissa). This is the exact construction the
   * FairDraw POC uses, so byte-for-byte cross-checks against it hold.
   */
  readUniformFloat(): number {
    const bytes = this.read(7);
    let bits = 0n;
    for (let i = 0; i < 7; i++) bits = (bits << 8n) | BigInt(bytes[i]);
    bits = bits >> 3n; // keep top 53 bits
    return Number(bits) / 2 ** 53;
  }
}

/** Create an Expand.v1 byte stream from a derived seed. */
export function createStream(seed: Uint8Array): ByteStream {
  return new ByteStream(seed);
}
