// Fair Draw contract store — types + constants.
//
// A Fair Draw contract is the immutable, public set of rules a host commits to
// before a round is generated (see src/lib/fairdraw/contract.ts on the SPA
// side). We store the canonical JSON in R2 under a random code; the SPA POSTs
// `{ contract }` and later fetches it by code from the verifier.
//
// Like short links, this is a deliberately tiny, opaque, anonymous store: the
// contract is public draw rules (no PII), the commitment hash makes it
// tamper-evident, and the code just addresses the blob. Codes are permanent.

export const FAIRDRAW_KEY = (code: string): string => `fairdraw/${code}.json`;

// A contract carries the full generation settings, which can include a pasted
// custom GeoJSON — so allow generously, but cap to bound abuse. 1 MB is far more
// than any real round needs.
export const MAX_CONTRACT_BYTES = 1_048_576;

/** Minimal shape check — enough to reject obvious junk before storing. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function looksLikeContract(c: any): boolean {
  return !!c && typeof c === 'object' && c.generation && typeof c.generation === 'object' && c.target && typeof c.target.drawTimeUtc === 'string';
}
