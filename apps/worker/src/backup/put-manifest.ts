// PUT /backups/me/contexts/:ctxId — store a context-backup manifest.
//
// Protocol invariant: the manifest is the LAST thing written. Every blob it
// references must already exist, otherwise we refuse with 409 and the list of
// missing hashes (the client uploads them and retries). A listed backup is
// therefore always fully restorable — a crash mid-upload can orphan blobs,
// never truncate a manifest.

import { extractBearer, validateBearer } from '../lib/auth';
import { KEEP_VERSIONS, MAX_CONTEXTS, MAX_MANIFEST_BYTES, MIN_PUT_INTERVAL_MS, blobKey, contextsPrefix, latestKey, versionKey, versionsPrefix } from './limits';
import { CTX_ID_RE, validateManifest } from './validate';
import type { Env } from '../types';

export async function handlePutBackupManifest(request: Request, env: Env, ctxId: string): Promise<Response> {
  const auth = await validateBearer(extractBearer(request));
  if (!auth) return new Response('Unauthorized', { status: 401 });
  if (!CTX_ID_RE.test(ctxId)) return new Response('Invalid context id', { status: 400 });

  const raw = await request.text();
  if (new TextEncoder().encode(raw).length > MAX_MANIFEST_BYTES) {
    return new Response(`Manifest exceeds ${MAX_MANIFEST_BYTES} bytes`, { status: 413 });
  }
  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    return new Response('Invalid JSON body', { status: 400 });
  }
  const check = validateManifest(body, ctxId);
  if (!check.ok) return new Response(check.error, { status: 400 });
  const manifest = check.manifest;

  // Per-context rate limit off the server-side upload time of latest.json —
  // the client-supplied updatedAt is display-only and never trusted here.
  const existing = await env.CSV_BUCKET.head(latestKey(auth.discord_id, ctxId));
  if (existing) {
    const elapsed = Date.now() - existing.uploaded.getTime();
    if (elapsed >= 0 && elapsed < MIN_PUT_INTERVAL_MS) {
      const retryAfterSec = Math.max(1, Math.ceil((MIN_PUT_INTERVAL_MS - elapsed) / 1000));
      return new Response('Too many backups — slow down', {
        status: 429,
        headers: { 'Retry-After': String(retryAfterSec) },
      });
    }
  } else {
    // New context: enforce the per-user context cap.
    const listing = await env.CSV_BUCKET.list({
      prefix: contextsPrefix(auth.discord_id),
      delimiter: '/',
    });
    if (listing.delimitedPrefixes.length >= MAX_CONTEXTS) {
      return new Response(`Backup limit reached (${MAX_CONTEXTS} contexts)`, { status: 413 });
    }
  }

  // Blobs-first invariant: refuse to write a manifest whose blobs aren't all up.
  const hashes = Object.keys(manifest.blobs);
  const heads = await Promise.all(hashes.map((hash) => env.CSV_BUCKET.head(blobKey(auth.discord_id, hash))));
  const missingBlobs = hashes.filter((_, i) => !heads[i]);
  if (missingBlobs.length > 0) {
    return new Response(JSON.stringify({ missingBlobs }), {
      status: 409,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  const json = JSON.stringify(manifest);
  await Promise.all([
    env.CSV_BUCKET.put(latestKey(auth.discord_id, ctxId), json, {
      httpMetadata: { contentType: 'application/json' },
    }),
    env.CSV_BUCKET.put(versionKey(auth.discord_id, ctxId, manifest.updatedAt), json, {
      httpMetadata: { contentType: 'application/json' },
    }),
  ]);

  // Prune version history beyond KEEP_VERSIONS (best-effort — a failed prune
  // just leaves an extra version for next time).
  try {
    const versions = await env.CSV_BUCKET.list({ prefix: versionsPrefix(auth.discord_id, ctxId) });
    const keys = versions.objects.map((o) => o.key).sort(); // v/<updatedAt>.json sorts by time
    const excess = keys.slice(0, Math.max(0, keys.length - KEEP_VERSIONS));
    if (excess.length > 0) await env.CSV_BUCKET.delete(excess);
  } catch (e) {
    console.warn('[backup] version prune failed:', e);
  }

  return new Response(JSON.stringify({ ok: true }), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });
}
