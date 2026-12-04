// Pure validation for backup payloads — kept side-effect free so the logic
// is unit-testable and the handlers stay thin (the worker package only
// typechecks; it has no test runner).

import { MAX_BLOB_REFS } from './limits';
import type { BackupManifest } from '../types';

export const HASH_RE = /^[0-9a-f]{64}$/;
/** Context ids are uid()-style tokens; anything URL-hostile is rejected. */
export const CTX_ID_RE = /^[\w-]{1,64}$/;

const MAX_NAME_LEN = 200;
const MAX_DEVICE_LEN = 80;

export type ValidationResult = { ok: true; manifest: BackupManifest } | { ok: false; error: string };

export function validateManifest(body: unknown, pathCtxId: string): ValidationResult {
  const m = body as Partial<BackupManifest> | null;
  if (!m || typeof m !== 'object') return { ok: false, error: 'Body must be a JSON object' };
  if (m.schemaVersion !== 1) return { ok: false, error: 'Unsupported schemaVersion' };
  if (typeof m.contextId !== 'string' || !CTX_ID_RE.test(m.contextId)) {
    return { ok: false, error: 'Invalid contextId' };
  }
  if (m.contextId !== pathCtxId) {
    return { ok: false, error: 'contextId does not match the URL' };
  }
  if (typeof m.name !== 'string' || m.name.length === 0 || m.name.length > MAX_NAME_LEN) {
    return { ok: false, error: 'Invalid name' };
  }
  if (typeof m.updatedAt !== 'number' || !Number.isFinite(m.updatedAt) || m.updatedAt <= 0) {
    return { ok: false, error: 'Invalid updatedAt' };
  }
  if (typeof m.deviceLabel !== 'string' || m.deviceLabel.length > MAX_DEVICE_LEN) {
    return { ok: false, error: 'Invalid deviceLabel' };
  }
  const s = m.stats as Record<string, unknown> | undefined;
  if (
    !s ||
    typeof s !== 'object' ||
    !['rounds', 'lockedRounds', 'submissions', 'players', 'teams'].every((k) => typeof s[k] === 'number' && Number.isFinite(s[k] as number)) ||
    typeof s.hasPublished !== 'boolean'
  ) {
    return { ok: false, error: 'Invalid stats' };
  }
  if (typeof m.contentHash !== 'string' || !HASH_RE.test(m.contentHash)) {
    return { ok: false, error: 'Invalid contentHash' };
  }
  if (!m.blobs || typeof m.blobs !== 'object' || Array.isArray(m.blobs)) {
    return { ok: false, error: 'Invalid blobs table' };
  }
  const entries = Object.entries(m.blobs);
  if (entries.length > MAX_BLOB_REFS) {
    return { ok: false, error: `Too many blob references (max ${MAX_BLOB_REFS})` };
  }
  for (const [hash, size] of entries) {
    if (!HASH_RE.test(hash) || typeof size !== 'number' || !Number.isFinite(size) || size < 0) {
      return { ok: false, error: 'Invalid blobs table entry' };
    }
  }
  if (typeof m.yaml !== 'string' || m.yaml.length === 0) {
    return { ok: false, error: 'Missing yaml payload' };
  }
  return { ok: true, manifest: m as BackupManifest };
}

/** SHA-256 hex of a UTF-8 string (Workers runtime SubtleCrypto). */
export async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
