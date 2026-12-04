// Recorded drand rounds for the fake relays. drand's randomness is public: anyone can fetch these
// from any relay. Copied from @tpg-kit/fairdraw's tests (fairdraw.test.ts, the pasted-round case),
// so a Fair Draw verified on the mock checks real randomness. Quicknet is unchained, so a round is
// its signature alone (randomness = SHA-256(signature), drand.ts).

/** Quicknet round 29168212: the first round at or after 2026-06-01T10:00:00Z. */
export const DRAND_ROUNDS: readonly { round: number; signature: string }[] = [
  {
    round: 29168212,
    signature: 'a0ed66451bb6fe6ab626cac2bbbe4bea66e70e8fc7f6bd1138aef8a1e0cab8a9d6f0c2b240e24f54be805c31fd719c13',
  },
];

/** The draw time whose round is recorded above: a contract drawn then verifies on the mock. */
export const RECORDED_DRAW_TIME = '2026-06-01T10:00:00Z';
