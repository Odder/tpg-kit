// The mock's time and randomness: a clock that starts where the options say and moves only when it's
// told to (or, if asked, with real time from that start), and a seeded source. The fakes read
// nothing else, so a run of the mock is the same every time.

export interface MockClock {
  /** The fakes' now, in epoch ms. */
  now(): number;
  /** Move the clock on (rate limits, session expiry). */
  advance(ms: number): void;
  /** Set the clock. */
  set(ms: number): void;
}

/** A clock at `start`. With `realTime`, it runs at real speed from there. */
export function createClock(start: number, realTime = false): MockClock {
  let offset = 0;
  let base = start;
  const since = realTime ? Date.now() : 0;
  const now = () => base + offset + (realTime ? Date.now() - since : 0);
  return {
    now,
    advance: (ms) => {
      offset += ms;
    },
    set: (ms) => {
      base = ms;
      offset = 0 - (realTime ? Date.now() - since : 0);
    },
  };
}

export interface MockRandom {
  /** A number in [0, 1). */
  next(): number;
  /** A byte, 0-255 (what `crypto.getRandomValues` gives the Worker). */
  byte(): number;
}

/** A seeded source (mulberry32). */
export function createRandom(seed: number): MockRandom {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return { next, byte: () => Math.floor(next() * 256) };
}

const CODE_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';

/** A 7-character base62 code, minted as the Worker mints them (short/types.ts). */
export function mintCode(random: MockRandom): string {
  let out = '';
  for (let i = 0; i < 7; i++) out += CODE_ALPHABET[random.byte() % CODE_ALPHABET.length];
  return out;
}
