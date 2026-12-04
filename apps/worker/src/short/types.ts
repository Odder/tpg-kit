// Short-link types + constants, mirrored on the SPA side in
// src/lib/share/short-link.ts. A short link is just a `code → url` mapping:
// the SPA POSTs a long share URL, we mint a random code and store it; hitting
// `/s/:code` 302s back to the stored URL.
//
// This is a deliberately tiny, opaque store — no auth, no ownership. The only
// trust boundary that matters is the open-redirect guard (see create.ts): we
// refuse to store any URL that doesn't point back at our own app, so a code can
// never be used to bounce a victim to an attacker's site.

export interface ShortLink {
  schema_version: 1;
  url: string;
  created_ms: number;
}

/** R2 key for a stored short link. */
export const SHORT_KEY = (code: string): string => `short/${code}.json`;

// Codes are case-sensitive base62. 7 chars → 62^7 ≈ 3.5e12 combinations, so
// random minting collides essentially never; we still retry on the off chance.
export const CODE_LENGTH = 7;
const CODE_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
export const CODE_RE = /^[A-Za-z0-9]{6,12}$/;

export function isValidCode(code: string): boolean {
  return CODE_RE.test(code);
}

/** Mint a random base62 code using the Workers crypto RNG. */
export function mintCode(): string {
  const bytes = new Uint8Array(CODE_LENGTH);
  crypto.getRandomValues(bytes);
  let out = '';
  for (let i = 0; i < CODE_LENGTH; i++) {
    out += CODE_ALPHABET[bytes[i] % CODE_ALPHABET.length];
  }
  return out;
}

// A share URL is a packed query string, not a snapshot — even the worst case
// (80 targets + a full roster) lands well under 4 KB. Anything past this is
// either abuse or a bug, so we reject rather than store it.
export const MAX_URL_LENGTH = 4096;
