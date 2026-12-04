// DELETE /backups/me/contexts/:ctxId — remove a context's manifest + versions.
//
// Blobs are deliberately NOT garbage-collected: they may back other contexts'
// manifests or older versions, and orphans cost next to nothing. A lazy
// mark-and-sweep can land later if quota pressure ever makes it worthwhile.

import { extractBearer, validateBearer } from '../lib/auth';
import { contextPrefix } from './limits';
import { CTX_ID_RE } from './validate';
import type { Env } from '../types';

export async function handleDeleteBackup(request: Request, env: Env, ctxId: string): Promise<Response> {
  const auth = await validateBearer(extractBearer(request));
  if (!auth) return new Response('Unauthorized', { status: 401 });
  if (!CTX_ID_RE.test(ctxId)) return new Response('Invalid context id', { status: 400 });

  let cursor: string | undefined;
  do {
    const listing = await env.CSV_BUCKET.list({
      prefix: contextPrefix(auth.discord_id, ctxId),
      cursor,
    });
    if (listing.objects.length > 0) {
      await env.CSV_BUCKET.delete(listing.objects.map((o) => o.key));
    }
    cursor = listing.truncated ? listing.cursor : undefined;
  } while (cursor);

  return new Response(null, { status: 204 });
}
