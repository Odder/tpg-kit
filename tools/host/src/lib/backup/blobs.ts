// Content-addressed blob extraction for cloud backups.
//
// Any string ≥ BLOB_THRESHOLD_BYTES anywhere in a HostConfig becomes a blob:
// the string is replaced by "tpgblob:sha256:<hex>" and its content is stored
// once, keyed by hash. A deliberate generic tree walk — no field allow-list —
// so `generation.customGeoJson`, every `exclusions[].geoJson`, and the copies
// duplicated into every round snapshot all collapse to one upload each.

import type { HostConfig } from '@tpg-kit/scoring';

export const BLOB_THRESHOLD_BYTES = 4096;
export const BLOB_PLACEHOLDER_RE = /^tpgblob:sha256:([0-9a-f]{64})$/;

const encoder = new TextEncoder();

export async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', encoder.encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** UTF-8 byte length, measuring precisely only when the char count is close
 *  enough to the threshold to matter (bytes ≥ chars, ≤ 3× chars for BMP). */
function crossesThreshold(s: string): boolean {
  if (s.length >= BLOB_THRESHOLD_BYTES) return true;
  if (s.length * 3 < BLOB_THRESHOLD_BYTES) return false;
  return encoder.encode(s).length >= BLOB_THRESHOLD_BYTES;
}

function isBlobCandidate(s: string): boolean {
  // A string that already IS a placeholder is never re-extracted — hashing it
  // would nest placeholders and break the restore substitution.
  return !BLOB_PLACEHOLDER_RE.test(s) && crossesThreshold(s);
}

/**
 * Deep-walk `ctx`; replace every qualifying string with a placeholder. Pure —
 * the input is never mutated. Identical strings share one blob entry.
 */
export async function extractBlobs(ctx: HostConfig): Promise<{ stripped: HostConfig; blobs: Map<string, string> }> {
  // Pass 1 (sync): collect the unique large strings.
  const uniques = new Set<string>();
  collect(ctx, uniques);

  // Hash each unique string once (SubtleCrypto is async, so hashing is a
  // separate pass from the sync rewrite).
  const hashByContent = new Map<string, string>();
  const blobs = new Map<string, string>();
  for (const content of uniques) {
    const hash = await sha256Hex(content);
    hashByContent.set(content, hash);
    blobs.set(hash, content);
  }

  // Pass 2 (sync): rewrite with placeholders.
  const stripped = rewrite(ctx, (s) => {
    const hash = hashByContent.get(s);
    return hash ? `tpgblob:sha256:${hash}` : s;
  }) as HostConfig;
  return { stripped, blobs };
}

/**
 * Inverse of extractBlobs: replace placeholders using `blobText`. Only hashes
 * `known` contains are substituted — a user string that merely looks like a
 * placeholder passes through untouched. `blobText` may throw for a hash it
 * cannot produce (a missing blob fails the whole restore, by design).
 */
export function injectBlobs<T>(value: T, known: ReadonlySet<string>, blobText: (hash: string) => string): T {
  return rewrite(value, (s) => {
    const m = BLOB_PLACEHOLDER_RE.exec(s);
    return m && known.has(m[1]) ? blobText(m[1]) : s;
  }) as T;
}

function collect(value: unknown, out: Set<string>): void {
  if (typeof value === 'string') {
    if (isBlobCandidate(value)) out.add(value);
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) collect(item, out);
    return;
  }
  if (value && typeof value === 'object') {
    for (const v of Object.values(value)) collect(v, out);
  }
}

/** Structural clone with every string passed through `mapString`. */
function rewrite(value: unknown, mapString: (s: string) => string): unknown {
  if (typeof value === 'string') return mapString(value);
  if (Array.isArray(value)) return value.map((item) => rewrite(item, mapString));
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) out[k] = rewrite(v, mapString);
    return out;
  }
  return value;
}
