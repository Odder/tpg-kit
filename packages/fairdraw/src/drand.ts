/**
 * drand.ts — client for the drand distributed randomness beacon.
 *
 * Vendored from the FairDraw POC. Fetches a round from multiple independent
 * relays and requires them to agree, so a single compromised relay can't feed a
 * forged value. Uses the "quicknet" chain (3-second, unchained BLS rounds).
 *
 * drand docs: https://docs.drand.love/
 */

import { sha256, bytesToHex, hexToBytes } from './hash';

export interface ChainConfig {
  chainHash: string;
  publicKey: string;
  genesisTime: number; // unix seconds
  period: number; // seconds
  schemeId: string;
}

/** Quicknet — 3-second rounds, unchained (randomness = SHA-256(signature)). */
export const QUICKNET: ChainConfig = {
  chainHash: '52db9ba70e0cc0f6eaf7803dd07447a1f5477735fd3f661792ba94600c84e971',
  publicKey:
    '83cf0f2896adee7eb8b5f01fcad3912212c437e0073e911fb90022d3e760183c8c4b450b6a0a6c3ac6a5776a2d1064510d1fec758c921cc22b0e17e63aaf4bcb5ed66304de9cf809bd274ca73bab4af5a6e9c76a4bc09e76eae8991ef5ece45a',
  genesisTime: 1692803367,
  period: 3,
  schemeId: 'bls-unchained-g1-rfc9380',
};

/** Independent relays; a round is trusted only when ≥ minMatching agree. */
export const DEFAULT_RELAYS = ['https://api.drand.sh', 'https://api2.drand.sh', 'https://api3.drand.sh', 'https://drand.cloudflare.com'];

/** The first round whose scheduled time is ≥ the given unix time. */
export function timeToRound(unixSeconds: number, chain: ChainConfig = QUICKNET): number {
  const { genesisTime, period } = chain;
  if (unixSeconds <= genesisTime) return 1;
  return Math.ceil((unixSeconds - genesisTime) / period) + 1;
}

/** Scheduled unix time of a round. */
export function roundToTime(round: number, chain: ChainConfig = QUICKNET): number {
  return chain.genesisTime + (round - 1) * chain.period;
}

/** Verify a round is the first one at or after a target time (the round rule). */
export function verifyRoundForTime(
  round: number,
  targetUnixSeconds: number,
  chain: ChainConfig = QUICKNET,
): { valid: boolean; roundTime: number; prevRoundTime: number | null } {
  const roundTime = roundToTime(round, chain);
  const prevRoundTime = round > 1 ? roundToTime(round - 1, chain) : null;
  const valid = roundTime >= targetUnixSeconds && (round === 1 || (prevRoundTime as number) < targetUnixSeconds);
  return { valid, roundTime, prevRoundTime };
}

/** What the relays' answers are read for. A DOM Response is one. */
export interface RelayResponse {
  ok: boolean;
  status: number;
  // biome-ignore lint/suspicious/noExplicitAny: what a DOM Response's json() returns
  json(): Promise<any>;
}

/** fetch, as far as the relays need it: one absolute URL, no options. DOM fetch is one. */
export type RelayFetch = (url: string) => Promise<RelayResponse>;

export interface RoundData {
  round: number;
  randomness: string; // hex
  signature: string; // hex
}

/** randomness = SHA-256(signature) for unchained beacons (quicknet). */
function randomnessFromSignature(signatureHex: string): string {
  return bytesToHex(sha256(hexToBytes(signatureHex)));
}

async function fetchFromRelay(fetch: RelayFetch, relayUrl: string, round: number, chainHash: string): Promise<RoundData> {
  const url = `${relayUrl.replace(/\/$/, '')}/v2/chains/${chainHash}/rounds/${round}`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Relay ${relayUrl} returned ${res.status}`);
  const data = await res.json();
  // The v2 API returns only the signature for unchained beacons; derive randomness.
  if (!data.randomness && data.signature) data.randomness = randomnessFromSignature(data.signature);
  return data as RoundData;
}

export interface FetchRoundResult {
  round: RoundData;
  matchingRelays: string[];
  errors: { relay: string; error: string }[];
}

export interface FetchRoundOptions {
  /** How to reach the relays: the platform's fetch, passed in (the package never reads a global). */
  fetch: RelayFetch;
  relays?: string[];
  chain?: ChainConfig;
  /** Minimum relays that must return the same randomness (default 2). */
  minMatching?: number;
}

/** Fetch a round from multiple relays, requiring agreement. */
export async function fetchRound(round: number, options: FetchRoundOptions): Promise<FetchRoundResult> {
  const { fetch, relays = DEFAULT_RELAYS, chain = QUICKNET, minMatching = 2 } = options;

  const results = await Promise.allSettled(relays.map(async (relay) => ({ relay, data: await fetchFromRelay(fetch, relay, round, chain.chainHash) })));

  const byRandomness = new Map<string, { data: RoundData; relays: string[] }>();
  const errors: { relay: string; error: string }[] = [];

  results.forEach((result, i) => {
    if (result.status === 'fulfilled') {
      const { relay, data } = result.value;
      const group = byRandomness.get(data.randomness) ?? { data, relays: [] };
      group.relays.push(relay);
      byRandomness.set(data.randomness, group);
    } else {
      errors.push({ relay: relays[i], error: String(result.reason?.message ?? result.reason) });
    }
  });

  let best: { data: RoundData; relays: string[] } | null = null;
  for (const group of byRandomness.values()) {
    if (!best || group.relays.length > best.relays.length) best = group;
  }

  if (!best || best.relays.length < minMatching) {
    throw new Error(`Verification failed: only ${best?.relays.length ?? 0} relay(s) matched, need at least ${minMatching}.`);
  }

  return { round: best.data, matchingRelays: best.relays, errors };
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** Fetch a round, waiting until it exists (its scheduled time has passed). */
export async function fetchRoundWithWait(round: number, options: FetchRoundOptions & { maxWait?: number; pollInterval?: number }): Promise<FetchRoundResult> {
  const { maxWait = 30000, pollInterval = 1000, ...fetchOptions } = options;
  const chain = fetchOptions.chain ?? QUICKNET;
  const roundTime = roundToTime(round, chain);
  const now = Math.floor(Date.now() / 1000);

  if (roundTime > now) {
    const waitMs = (roundTime - now) * 1000 + 500;
    if (waitMs > maxWait) throw new Error(`Round ${round} not available for ${Math.ceil(waitMs / 1000)}s, exceeds maxWait`);
    await sleep(waitMs);
  }

  const deadline = Date.now() + maxWait;
  let lastError: unknown;
  while (Date.now() < deadline) {
    try {
      return await fetchRound(round, fetchOptions);
    } catch (e) {
      lastError = e;
      await sleep(pollInterval);
    }
  }
  throw lastError instanceof Error ? lastError : new Error(`Timeout waiting for round ${round}`);
}
