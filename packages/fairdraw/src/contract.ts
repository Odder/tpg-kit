/**
 * contract.ts — the Fair Draw contract: what a host commits to, and the single
 * code path that turns (contract + public beacon) into targets.
 *
 * The contract is canonicalized (RFC 8785) and hashed; that hash is the
 * commitment. It pins EVERYTHING the generated output depends on — the full
 * generation settings, the draw time, the beacon chain, the seed note, and the
 * boundary-dataset version — so a verifier who fetches the same contract and the
 * same drand round reproduces the identical targets.
 *
 * `runContract` is used by BOTH the host (auto-generate at draw time) and every
 * verifier, so there is exactly one algorithm, never a reimplementation.
 */

import type { GenerationSettings, GeneratedTarget } from '@tpg-kit/targets';
import { generateTargets, GEN_ALGO_V1, GEN_ALGO_V2, GEN_ALGO_V3, GEN_ALGO_V4, GEN_ALGO_V5 } from '@tpg-kit/targets';
import { COUNTRIES_VERSION } from '@tpg-kit/targets';
import { canonicalizeToBytes } from './jcs';
import { sha256, bytesToHex, hexToBytes } from './hash';
import { deriveMultiRoundSeed, DOMAIN_SEP } from './mixer';
import { createSeededRng } from './rng';
import { QUICKNET, DEFAULT_RELAYS, timeToRound, roundToTime, fetchRound, type ChainConfig, type RelayFetch } from './drand';

/**
 * The versioned generation algorithm. Bump on ANY change to generator.ts's
 * draw order or rng.ts — old contracts must keep running their pinned version
 * (runContract passes the contract's `algo` through to the generator, which
 * replays v1's pure rejection sampling when asked).
 * History: v1 = pure rejection sampling; v2 = length-banded endpoints/fixed
 * line draws sample the far end directly on the allowed distance ring, and
 * 'intersect' line anchoring (lines through fixed points); v3 = 'inside'
 * regions sample polygon-by-polygon under tight per-part bboxes, and banded
 * far ends stratify by region weight like drawPoint (fixes region-equal
 * weighting starving/erroring on archipelagos and mismatched region sizes);
 * v4 = 'discourage' (soft) masks, which spend an extra rng() draw thinning a
 * candidate that lands in one — how "avoid recent rounds" carries a round
 * forward without hard-blocking it; v5 = Natural Earth draws keep the file's
 * own country order (pinned by dataset.countriesVersion) instead of sorting by
 * name under the machine's default locale, so a contract draws the same on
 * every machine. A verifier that knows only v1–v4 refuses v5.
 */
export const ALGO_VERSION = GEN_ALGO_V5;

/** Every algorithm this build can replay — verifiers reject anything else. */
export const KNOWN_ALGO_VERSIONS: readonly string[] = [GEN_ALGO_V1, GEN_ALGO_V2, GEN_ALGO_V3, GEN_ALGO_V4, GEN_ALGO_V5];

export const ROUND_RULE = 'first_round_whose_scheduled_time_gte_draw_time' as const;

/** Bits of independent randomness one drand round contributes to the seed. */
export const BITS_PER_ROUND = 256;

/**
 * Entropy (bits) one generated target carries, so we can size the seed. A single
 * coordinate is two full-precision axes = 2 × 53 bits (matches the Expand.v1
 * float and FairDraw's geo estimate); a line has two such endpoints.
 */
function bitsPerTarget(gen: GenerationSettings): number {
  if (gen.targetMode === 'line') {
    const anchor = gen.lineAnchor ?? 'endpoints';
    // 'fixed' samples only the free end; 'pairs' is a selection from anchors;
    // intersect ×2 is a selection plus a length + split draw.
    if (anchor === 'fixed' || anchor === 'pairs') return 106;
    if (anchor === 'intersect' && gen.lineIntersectCount === 2) return 106;
    return 212; // endpoints / midpoint / intersect ×1 (coord + length ≈ 2 coords)
  }
  return 106; // point, or a circle's centre (radius is fixed, no entropy)
}

/** Total entropy the whole round wants, in bits. */
export function estimateEntropyBits(gen: GenerationSettings): number {
  const count = Math.max(1, Math.min(100, Math.floor(gen.targetCount || 1)));
  return count * bitsPerTarget(gen);
}

/**
 * How many consecutive drand rounds to mix so the seed carries at least as much
 * entropy as the draw needs. One 256-bit round is plenty for a handful of
 * targets; a large round (e.g. 30 lines) needs several so every outcome is
 * reachable — the same reason FairDraw uses multiple rounds for big shuffles.
 */
export function requiredRounds(gen: GenerationSettings): number {
  return Math.max(1, Math.ceil(estimateEntropyBits(gen) / BITS_PER_ROUND));
}

/**
 * How far before the draw time the EARLIEST mixed round sits, in seconds. With
 * the window anchored at the draw time, this is the lead the host needs: commit
 * before this, so every mixed round is still unpublished at commit time.
 */
export function entropyLeadSeconds(rounds: number, chain: ChainConfig = QUICKNET): number {
  return Math.max(0, rounds - 1) * chain.period;
}

export interface FairDrawContract {
  v: 1;
  /** Generation algorithm identity (generator.ts + rng.ts). */
  algo: string;
  beacon: {
    type: 'drand';
    chainHash: string;
    relayUrls: string[];
  };
  target: {
    mode: 'time';
    /** ISO 8601 UTC instant the draw fires. */
    drawTimeUtc: string;
    roundRule: string;
    /** Consecutive drand rounds mixed into the seed. Always 1 for TPG. */
    roundCount: number;
  };
  mixer: {
    hash: 'SHA-256';
    domainSep: string;
  };
  /** Host's note — makes the draw unique and human-recognisable. */
  seed: string;
  dataset: {
    /** Content hash of the countries GeoJSON, so land/country draws are byte-exact. */
    countriesVersion: string;
  };
  /** The full generation settings — the rules of the draw. */
  generation: GenerationSettings;
}

export interface BuildContractInput {
  drawTimeUtc: string;
  seed: string;
  generation: GenerationSettings;
  chain?: ChainConfig;
  relayUrls?: string[];
  /** Override the auto-computed round count (tests / manual control). */
  roundCount?: number;
}

/** Build a contract from a host's current settings + chosen draw time. */
export function buildContract(input: BuildContractInput): FairDrawContract {
  const chain = input.chain ?? QUICKNET;
  const time = new Date(input.drawTimeUtc);
  if (Number.isNaN(time.getTime())) throw new Error('Invalid drawTimeUtc');
  return {
    v: 1,
    algo: ALGO_VERSION,
    beacon: {
      type: 'drand',
      chainHash: chain.chainHash,
      relayUrls: input.relayUrls ?? DEFAULT_RELAYS,
    },
    target: {
      mode: 'time',
      drawTimeUtc: time.toISOString(),
      roundRule: ROUND_RULE,
      // Enough rounds to cover the draw's entropy (≥1). Overridable for tests.
      roundCount: input.roundCount ?? requiredRounds(input.generation),
    },
    mixer: { hash: 'SHA-256', domainSep: DOMAIN_SEP },
    seed: input.seed,
    dataset: { countriesVersion: COUNTRIES_VERSION },
    generation: input.generation,
  };
}

/** The commitment: SHA-256 of the canonical contract. */
export function contractHash(contract: FairDrawContract): { bytes: Uint8Array; hex: string } {
  const bytes = sha256(canonicalizeToBytes(contract));
  return { bytes, hex: bytesToHex(bytes) };
}

/**
 * The drand rounds this contract mixes, in chronological order. The window is
 * anchored at its END: the LAST round is the one at/after the draw time, and the
 * extra entropy comes from the (roundCount − 1) rounds immediately before it. So
 * the draw completes exactly at the draw time (all rounds already exist by then),
 * not roundCount·period afterwards. Fairness is unaffected — the anchor round is
 * always in the future at commit time, which is all a commit-reveal needs.
 */
export function contractRounds(contract: FairDrawContract, chain: ChainConfig = QUICKNET): number[] {
  const drawUnix = Math.floor(new Date(contract.target.drawTimeUtc).getTime() / 1000);
  const anchor = timeToRound(drawUnix, chain); // the draw-time round = the LAST round
  const n = Math.max(1, contract.target.roundCount);
  const first = Math.max(1, anchor - (n - 1));
  return Array.from({ length: anchor - first + 1 }, (_, i) => first + i);
}

/** The anchor round tied to the draw time (the last / most-recent round used). */
export function contractAnchorRound(contract: FairDrawContract, chain: ChainConfig = QUICKNET): number {
  const rounds = contractRounds(contract, chain);
  return rounds[rounds.length - 1];
}

/** Scheduled UTC (seconds) of the draw — the anchor round's time. */
export function contractRoundTime(contract: FairDrawContract, chain: ChainConfig = QUICKNET): number {
  return roundToTime(contractAnchorRound(contract, chain), chain);
}

/** When the draw can complete: the anchor (last) round's time — i.e. the draw time. */
export function beaconReadyTime(contract: FairDrawContract, chain: ChainConfig = QUICKNET): number {
  return roundToTime(contractAnchorRound(contract, chain), chain);
}

export interface FetchBeaconOptions {
  /** How to reach the drand relays: the platform's fetch, passed in. */
  fetch: RelayFetch;
  chain?: ChainConfig;
  /** Live progress: called after each round is fetched-and-agreed. */
  onProgress?: (done: number, total: number) => void;
}

/**
 * Fetch every round's randomness (in order), each with multi-relay agreement.
 * Rounds are fetched in small parallel batches so a 25-round draw reports live
 * progress rather than stalling silently behind one big Promise.all.
 */
export async function fetchContractBeacon(
  contract: FairDrawContract,
  opts: FetchBeaconOptions,
): Promise<{ randomness: string[]; relays: string[]; rounds: number[] }> {
  const chain = opts.chain ?? QUICKNET;
  const rounds = contractRounds(contract, chain);
  const results: Awaited<ReturnType<typeof fetchRound>>[] = new Array(rounds.length);
  let done = 0;
  opts.onProgress?.(0, rounds.length);
  const BATCH = 4;
  for (let i = 0; i < rounds.length; i += BATCH) {
    const batch = rounds.slice(i, i + BATCH);
    await Promise.all(
      batch.map(async (r, j) => {
        results[i + j] = await fetchRound(r, { chain, fetch: opts.fetch });
        opts.onProgress?.(++done, rounds.length);
      }),
    );
  }
  const relays = [...new Set(results.flatMap((x) => x.matchingRelays))];
  return { randomness: results.map((x) => x.round.randomness), relays, rounds };
}

/**
 * How many of the window's rounds have already been PUBLISHED at `nowMs` — pure
 * clock math (a round exists once its scheduled time passes), so the live
 * "randomness arriving" display works even in airgap mode with zero network.
 */
export function publishedRounds(rounds: number[], nowMs: number, chain: ChainConfig = QUICKNET): number {
  let n = 0;
  for (const r of rounds) if (roundToTime(r, chain) * 1000 <= nowMs) n++;
  return n;
}

/** Derive the 32-byte (×roundCount) seed from the contract + beacon randomness. */
export function deriveContractSeed(contract: FairDrawContract, beaconRandomnessHex: string | string[]): Uint8Array {
  const hexes = Array.isArray(beaconRandomnessHex) ? beaconRandomnessHex : [beaconRandomnessHex];
  const specHash = contractHash(contract).bytes;
  return deriveMultiRoundSeed(specHash, contract.seed, hexes.map(hexToBytes), contract.mixer.domainSep);
}

/**
 * Run the contract: derive the seed from the beacon randomness and generate the
 * targets deterministically. The one function the host and both verifiers share.
 */
export async function runContract(
  contract: FairDrawContract,
  beaconRandomnessHex: string | string[],
  onProgress?: (done: number, total: number) => void,
): Promise<GeneratedTarget[]> {
  if (!KNOWN_ALGO_VERSIONS.includes(contract.algo)) {
    throw new Error(
      `This contract pins generation algorithm "${contract.algo}", which this verifier doesn't know — ` + 'update to (or download) the latest verifier.',
    );
  }
  const seed = deriveContractSeed(contract, beaconRandomnessHex);
  const rng = createSeededRng(seed);
  // The pinned algo travels into the generator so an old contract replays the
  // exact draw sequence it committed to — on the map it committed to: Fair
  // Draw is frozen on Natural Earth (dataset.countriesVersion pins its bytes).
  return generateTargets(contract.generation, onProgress, { rng, algo: contract.algo, dataset: 'natural-earth' });
}
