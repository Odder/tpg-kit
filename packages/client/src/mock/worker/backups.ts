// The fake Worker's cloud backups: each answer follows the Worker's handler in
// apps/worker/src/backup/{list, get-manifest, put-manifest, delete, blob, validate, limits}.ts,
// cited by file. A list row's `sizeBytes` is the stored manifest's size in bytes, as R2 reports it.

import type { BackupListEntry, BackupManifest } from '../../backup-types';
import { extractBearer, validateBearer } from '../discord';
import { byteLength, type MockRequest, sha256Hex, text } from '../http';
import type { StoredBackups } from '../state';
import { invalidJson, unauthorized, type WorkerEnv } from './env';

/** backup/limits.ts. */
const MAX_MANIFEST_BYTES = 4 * 1024 * 1024;
const MAX_BLOB_BYTES = 8 * 1024 * 1024;
const MAX_CONTEXTS = 20;
const KEEP_VERSIONS = 10;
const MAX_BLOB_REFS = 300;
const MAX_TOTAL_BLOB_BYTES = 200 * 1024 * 1024;
const MIN_PUT_INTERVAL_MS = 60 * 1000;

/** backup/validate.ts. */
const HASH_RE = /^[0-9a-f]{64}$/;
const CTX_ID_RE = /^[\w-]{1,64}$/;
const MAX_NAME_LEN = 200;
const MAX_DEVICE_LEN = 80;

const jsonOk = () => new Response(JSON.stringify({ ok: true }), { status: 200, headers: { 'Content-Type': 'application/json' } });

function backupsOf(env: WorkerEnv, userId: string): StoredBackups {
  let mine = env.state.backups.get(userId);
  if (!mine) {
    mine = { contexts: new Map(), blobs: new Map() };
    env.state.backups.set(userId, mine);
  }
  return mine;
}

/** backup/validate.ts, its errors word for word. */
function validateManifest(body: unknown, pathCtxId: string): { ok: true; manifest: BackupManifest } | { ok: false; error: string } {
  const m = body as Partial<BackupManifest> | null;
  if (!m || typeof m !== 'object') return { ok: false, error: 'Body must be a JSON object' };
  if (m.schemaVersion !== 1) return { ok: false, error: 'Unsupported schemaVersion' };
  if (typeof m.contextId !== 'string' || !CTX_ID_RE.test(m.contextId)) return { ok: false, error: 'Invalid contextId' };
  if (m.contextId !== pathCtxId) return { ok: false, error: 'contextId does not match the URL' };
  if (typeof m.name !== 'string' || m.name.length === 0 || m.name.length > MAX_NAME_LEN) return { ok: false, error: 'Invalid name' };
  if (typeof m.updatedAt !== 'number' || !Number.isFinite(m.updatedAt) || m.updatedAt <= 0) return { ok: false, error: 'Invalid updatedAt' };
  if (typeof m.deviceLabel !== 'string' || m.deviceLabel.length > MAX_DEVICE_LEN) return { ok: false, error: 'Invalid deviceLabel' };
  const s = m.stats as Record<string, unknown> | undefined;
  if (
    !s ||
    typeof s !== 'object' ||
    !['rounds', 'lockedRounds', 'submissions', 'players', 'teams'].every((k) => typeof s[k] === 'number' && Number.isFinite(s[k] as number)) ||
    typeof s.hasPublished !== 'boolean'
  ) {
    return { ok: false, error: 'Invalid stats' };
  }
  if (typeof m.contentHash !== 'string' || !HASH_RE.test(m.contentHash)) return { ok: false, error: 'Invalid contentHash' };
  if (!m.blobs || typeof m.blobs !== 'object' || Array.isArray(m.blobs)) return { ok: false, error: 'Invalid blobs table' };
  const entries = Object.entries(m.blobs);
  if (entries.length > MAX_BLOB_REFS) return { ok: false, error: `Too many blob references (max ${MAX_BLOB_REFS})` };
  for (const [hash, size] of entries) {
    if (!HASH_RE.test(hash) || typeof size !== 'number' || !Number.isFinite(size) || size < 0) return { ok: false, error: 'Invalid blobs table entry' };
  }
  if (typeof m.yaml !== 'string' || m.yaml.length === 0) return { ok: false, error: 'Missing yaml payload' };
  return { ok: true, manifest: m as BackupManifest };
}

/** GET /backups/me/contexts (backup/list.ts): rows newest first, no Cache-Control. */
export function listBackups(env: WorkerEnv, request: MockRequest): Response {
  const auth = validateBearer(env.state, extractBearer(request.headers));
  if (!auth) return unauthorized();
  const mine = env.state.backups.get(auth.discord_id);
  const rows: BackupListEntry[] = [];
  for (const [, context] of [...(mine?.contexts ?? new Map<string, never>())].sort(([a], [b]) => (`${a}/` < `${b}/` ? -1 : 1))) {
    const m = JSON.parse(context.latest) as BackupManifest;
    if (typeof m.contextId !== 'string' || typeof m.updatedAt !== 'number') continue;
    rows.push({
      contextId: m.contextId,
      name: m.name,
      updatedAt: m.updatedAt,
      deviceLabel: m.deviceLabel,
      stats: m.stats,
      contentHash: m.contentHash,
      sizeBytes: byteLength(context.latest),
    });
  }
  rows.sort((a, b) => b.updatedAt - a.updatedAt);
  return new Response(JSON.stringify(rows), { status: 200, headers: { 'Content-Type': 'application/json' } });
}

/** GET /backups/me/contexts/:ctx (backup/get-manifest.ts). */
export function getManifest(env: WorkerEnv, request: MockRequest, ctxId: string): Response {
  const auth = validateBearer(env.state, extractBearer(request.headers));
  if (!auth) return unauthorized();
  if (!CTX_ID_RE.test(ctxId)) return text(400, 'Invalid context id');
  const context = env.state.backups.get(auth.discord_id)?.contexts.get(ctxId);
  if (!context) return text(404, 'Not found');
  return new Response(context.latest, { status: 200, headers: { 'Content-Type': 'application/json' } });
}

/** PUT /backups/me/contexts/:ctx (backup/put-manifest.ts): blobs first, the manifest last. */
export function putManifest(env: WorkerEnv, request: MockRequest, ctxId: string): Response {
  const auth = validateBearer(env.state, extractBearer(request.headers));
  if (!auth) return unauthorized();
  if (!CTX_ID_RE.test(ctxId)) return text(400, 'Invalid context id');
  const raw = request.body ?? '';
  if (byteLength(raw) > MAX_MANIFEST_BYTES) return text(413, `Manifest exceeds ${MAX_MANIFEST_BYTES} bytes`);
  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    return invalidJson();
  }
  const check = validateManifest(body, ctxId);
  if (!check.ok) return text(400, check.error);
  const manifest = check.manifest;
  const mine = backupsOf(env, auth.discord_id);
  const existing = mine.contexts.get(ctxId);
  if (existing) {
    const elapsed = env.clock.now() - existing.uploadedAt;
    if (elapsed >= 0 && elapsed < MIN_PUT_INTERVAL_MS) {
      const retryAfterSec = Math.max(1, Math.ceil((MIN_PUT_INTERVAL_MS - elapsed) / 1000));
      return text(429, 'Too many backups — slow down', { 'Retry-After': String(retryAfterSec) });
    }
  } else if (mine.contexts.size >= MAX_CONTEXTS) {
    return text(413, `Backup limit reached (${MAX_CONTEXTS} contexts)`);
  }
  const missingBlobs = Object.keys(manifest.blobs).filter((hash) => !mine.blobs.has(hash));
  if (missingBlobs.length > 0) {
    return new Response(JSON.stringify({ missingBlobs }), { status: 409, headers: { 'Content-Type': 'application/json' } });
  }
  const stored = JSON.stringify(manifest);
  const versions = existing?.versions ?? new Map<number, string>();
  versions.set(manifest.updatedAt, stored);
  // Keep the newest KEEP_VERSIONS, by `v/<updatedAt>.json` key order (put-manifest.ts).
  const keys = [...versions.keys()].sort((a, b) => (`${a}.json` < `${b}.json` ? -1 : 1));
  for (const old of keys.slice(0, Math.max(0, keys.length - KEEP_VERSIONS))) versions.delete(old);
  mine.contexts.set(ctxId, { latest: stored, uploadedAt: env.clock.now(), versions });
  return jsonOk();
}

/** DELETE /backups/me/contexts/:ctx (backup/delete.ts): blobs stay. */
export function deleteBackup(env: WorkerEnv, request: MockRequest, ctxId: string): Response {
  const auth = validateBearer(env.state, extractBearer(request.headers));
  if (!auth) return unauthorized();
  if (!CTX_ID_RE.test(ctxId)) return text(400, 'Invalid context id');
  env.state.backups.get(auth.discord_id)?.contexts.delete(ctxId);
  return new Response(null, { status: 204 });
}

/** HEAD /backups/me/blobs/:hash (backup/blob.ts): no bodies. */
export function headBlob(env: WorkerEnv, request: MockRequest, hash: string): Response {
  const auth = validateBearer(env.state, extractBearer(request.headers));
  if (!auth) return new Response(null, { status: 401 });
  if (!HASH_RE.test(hash)) return new Response(null, { status: 400 });
  return new Response(null, { status: env.state.backups.get(auth.discord_id)?.blobs.has(hash) ? 200 : 404 });
}

/** GET /backups/me/blobs/:hash (backup/blob.ts). */
export function getBlob(env: WorkerEnv, request: MockRequest, hash: string): Response {
  const auth = validateBearer(env.state, extractBearer(request.headers));
  if (!auth) return unauthorized();
  if (!HASH_RE.test(hash)) return text(400, 'Invalid hash');
  const blob = env.state.backups.get(auth.discord_id)?.blobs.get(hash);
  if (blob === undefined) return text(404, 'Not found');
  return new Response(blob, { status: 200, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
}

/** PUT /backups/me/blobs/:hash (backup/blob.ts): immutable, its key its own SHA-256. */
export async function putBlob(env: WorkerEnv, request: MockRequest, hash: string): Promise<Response> {
  const auth = validateBearer(env.state, extractBearer(request.headers));
  if (!auth) return unauthorized();
  if (!HASH_RE.test(hash)) return text(400, 'Invalid hash');
  const mine = backupsOf(env, auth.discord_id);
  if (mine.blobs.has(hash)) return jsonOk();
  const content = request.body ?? '';
  const bytes = byteLength(content);
  if (bytes > MAX_BLOB_BYTES) return text(413, `Blob exceeds ${MAX_BLOB_BYTES} bytes`);
  if ((await sha256Hex(content)) !== hash) return text(400, 'Hash mismatch');
  let total = 0;
  for (const blob of mine.blobs.values()) total += byteLength(blob);
  if (total + bytes > MAX_TOTAL_BLOB_BYTES) return text(413, 'Backup storage quota exceeded');
  mine.blobs.set(hash, content);
  return jsonOk();
}
