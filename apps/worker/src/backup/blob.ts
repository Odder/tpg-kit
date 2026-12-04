// HEAD/GET/PUT /backups/me/blobs/:hash — content-addressed blob storage.
//
// Blobs are immutable: the key IS the SHA-256 of the content, verified
// server-side on write, so a buggy or malicious client can never poison the
// store — at worst it uploads garbage under garbage's own hash. A PUT for an
// existing hash is an idempotent no-op, which is what makes the client's
// retry-after-409 loop safe.

import { extractBearer, validateBearer } from '../lib/auth';
import { MAX_BLOB_BYTES, MAX_TOTAL_BLOB_BYTES, blobKey, blobsPrefix } from './limits';
import { HASH_RE, sha256Hex } from './validate';
import type { Env } from '../types';

export async function handleHeadBlob(request: Request, env: Env, hash: string): Promise<Response> {
  const auth = await validateBearer(extractBearer(request));
  if (!auth) return new Response(null, { status: 401 });
  if (!HASH_RE.test(hash)) return new Response(null, { status: 400 });
  const head = await env.CSV_BUCKET.head(blobKey(auth.discord_id, hash));
  return new Response(null, { status: head ? 200 : 404 });
}

export async function handleGetBlob(request: Request, env: Env, hash: string): Promise<Response> {
  const auth = await validateBearer(extractBearer(request));
  if (!auth) return new Response('Unauthorized', { status: 401 });
  if (!HASH_RE.test(hash)) return new Response('Invalid hash', { status: 400 });
  const obj = await env.CSV_BUCKET.get(blobKey(auth.discord_id, hash));
  if (!obj) return new Response('Not found', { status: 404 });
  return new Response(obj.body, {
    status: 200,
    headers: { 'Content-Type': 'text/plain; charset=utf-8' },
  });
}

export async function handlePutBlob(request: Request, env: Env, hash: string): Promise<Response> {
  const auth = await validateBearer(extractBearer(request));
  if (!auth) return new Response('Unauthorized', { status: 401 });
  if (!HASH_RE.test(hash)) return new Response('Invalid hash', { status: 400 });

  const key = blobKey(auth.discord_id, hash);
  const existing = await env.CSV_BUCKET.head(key);
  if (existing) {
    // Already stored — immutability makes this a success, not a conflict.
    return new Response(JSON.stringify({ ok: true }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  const content = await request.text();
  const bytes = new TextEncoder().encode(content).length;
  if (bytes > MAX_BLOB_BYTES) {
    return new Response(`Blob exceeds ${MAX_BLOB_BYTES} bytes`, { status: 413 });
  }

  // The key must be the content's real hash — the integrity guarantee
  // restores rely on.
  const actual = await sha256Hex(content);
  if (actual !== hash) {
    return new Response('Hash mismatch', { status: 400 });
  }

  // Per-user total quota. Paged sum — bounded by quota/min-blob-size pages.
  let total = 0;
  let cursor: string | undefined;
  do {
    const listing = await env.CSV_BUCKET.list({ prefix: blobsPrefix(auth.discord_id), cursor });
    for (const obj of listing.objects) total += obj.size;
    cursor = listing.truncated ? listing.cursor : undefined;
  } while (cursor);
  if (total + bytes > MAX_TOTAL_BLOB_BYTES) {
    return new Response('Backup storage quota exceeded', { status: 413 });
  }

  await env.CSV_BUCKET.put(key, content, {
    httpMetadata: { contentType: 'text/plain; charset=utf-8' },
  });
  return new Response(JSON.stringify({ ok: true }), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });
}
